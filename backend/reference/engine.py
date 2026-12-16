import os
import time
import torch

torch.set_grad_enabled(False)


def rotate_half(x):
    h = x.shape[-1] // 2
    return torch.cat((-x[..., h:], x[..., :h]), dim=-1)


def apply_rope(x, cos, sin):
    return x * cos + rotate_half(x) * sin


def sample_token(logits, temperature=0.7, top_k=50, top_p=0.9):
    values, indices = torch.topk(logits.float() / temperature, min(top_k, logits.shape[-1]))
    probs = torch.softmax(values, dim=-1)
    keep = (probs.cumsum(-1) - probs) <= top_p
    probs = probs * keep
    probs = probs / probs.sum()
    return indices[torch.multinomial(probs, 1)]


class FastQwen:
    def __init__(self, model, tokenizer, max_len=4096):
        c = model.config
        self.m, self.head, self.tok = model.model, model.lm_head, tokenizer
        self.nq, self.nkv = c.num_attention_heads, c.num_key_value_heads
        self.H = c.hidden_size
        self.hd = self.H // self.nq
        self.g = self.nq // self.nkv
        self.max_len = max_len
        self.stop_ids = {i for i in (tokenizer.eos_token_id, c.eos_token_id) if isinstance(i, int)}
        self.stop_ids.add(tokenizer.convert_tokens_to_ids("<|im_end|>"))
        dev = next(model.parameters()).device
        dt = next(model.parameters()).dtype
        theta = c.rope_parameters["rope_theta"] if hasattr(c, "rope_parameters") and c.rope_parameters else c.rope_theta
        inv = 1.0 / (theta ** (torch.arange(0, self.hd, 2).float() / self.hd))
        f = torch.outer(torch.arange(max_len).float(), inv)
        e = torch.cat((f, f), -1)
        self.cos, self.sin = e.cos().to(dev, dt), e.sin().to(dev, dt)
        L = c.num_hidden_layers
        self.kc = torch.zeros(L, self.nkv, max_len, self.hd, device=dev, dtype=dt)
        self.vc = torch.zeros(L, self.nkv, max_len, self.hd, device=dev, dtype=dt)
        self.dev = dev
        self.pos = 0
        self.cached = []

    def forward(self, ids):
        s, p = ids.shape[1], self.pos
        assert p + s <= self.max_len, "context full"
        x = self.m.embed_tokens(ids)[0]
        cos, sin = self.cos[p:p + s], self.sin[p:p + s]
        mask = None
        if s > 1:
            mask = torch.triu(torch.ones(s, p + s, dtype=torch.bool, device=self.dev), diagonal=p + 1)

        for i, layer in enumerate(self.m.layers):
            a = layer.self_attn
            h = layer.input_layernorm(x)
            q = a.q_proj(h).view(s, self.nq, self.hd).transpose(0, 1)
            k = a.k_proj(h).view(s, self.nkv, self.hd).transpose(0, 1)
            v = a.v_proj(h).view(s, self.nkv, self.hd).transpose(0, 1)
            q, k = apply_rope(q, cos, sin), apply_rope(k, cos, sin)

            self.kc[i, :, p:p + s] = k
            self.vc[i, :, p:p + s] = v
            K, V = self.kc[i, :, :p + s], self.vc[i, :, :p + s]

            q = q.reshape(self.nkv, self.g * s, self.hd)
            sc = torch.matmul(q, K.transpose(-2, -1)) / (self.hd ** 0.5)
            if mask is not None:
                sc = sc.view(self.nkv, self.g, s, p + s).masked_fill(mask, float("-inf")).view(self.nkv, self.g * s, p + s)
            w = torch.softmax(sc, -1)
            o = torch.matmul(w, V).view(self.nkv, self.g, s, self.hd).reshape(self.nq, s, self.hd)
            o = o.transpose(0, 1).reshape(s, self.H)

            x = x + a.o_proj(o)
            x = x + layer.mlp(layer.post_attention_layernorm(x))

        self.pos += s
        return self.head(self.m.norm(x[-1:]))[0]

    def reset(self):
        self.pos = 0
        self.cached = []

    def prefill(self, ids_list):
        n = 0
        limit = min(len(ids_list), len(self.cached))
        while n < limit and ids_list[n] == self.cached[n]:
            n += 1
        n = min(n, len(ids_list) - 1)
        self.pos = n
        self.cached = self.cached[:n]
        new = torch.tensor([ids_list[n:]], dtype=torch.long, device=self.dev)
        logits = self.forward(new)
        self.cached = list(ids_list)
        return logits, n

    def generate(self, ids_list, max_new=300, temperature=0.7, top_k=50, top_p=0.9):
        max_new = min(max_new, self.max_len - len(ids_list) - 1)
        logits, _ = self.prefill(ids_list)
        for _ in range(max_new):
            nxt = sample_token(logits, temperature, top_k, top_p)
            t = nxt.item()
            if t in self.stop_ids:
                break
            self.cached.append(t)
            yield t
            logits = self.forward(nxt.view(1, 1))


class ChatSession:
    def __init__(self, engine, system="You are a helpful assistant.", max_new=512, temperature=0.7, top_k=50, top_p=0.9):
        self.e = engine
        self.tok = engine.tok
        self.system = system
        self.history = []
        self.max_new = max_new
        self.cfg = dict(temperature=temperature, top_k=top_k, top_p=top_p)
        self.last_stats = {}

    def _prompt_ids(self):
        msgs = [{"role": "system", "content": self.system}] + self.history
        text = self.tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True)
        return self.tok(text, return_tensors="pt")["input_ids"][0].tolist()

    def _fit(self):
        budget = self.e.max_len - self.max_new - 1
        ids = self._prompt_ids()
        while len(ids) > budget and len(self.history) > 1:
            self.history = self.history[2:] if len(self.history) > 2 else self.history[1:]
            ids = self._prompt_ids()
        return ids

    def stream(self, user_text):
        self.history.append({"role": "user", "content": user_text})
        ids = self._fit()
        out, shown = [], ""
        t0 = time.time()
        first = None
        for t in self.e.generate(ids, self.max_new, **self.cfg):
            if first is None:
                first = time.time() - t0
            out.append(t)
            d = self.tok.decode(out, skip_special_tokens=True)
            if d.endswith("�"):
                continue
            yield d[len(shown):]
            shown = d
        final = self.tok.decode(out, skip_special_tokens=True)
        if len(final) > len(shown):
            yield final[len(shown):]
        self.history.append({"role": "assistant", "content": final})
        dt = max(time.time() - t0, 1e-9)
        self.last_stats = dict(prompt_tokens=len(ids), new_tokens=len(out), first_token_s=first or 0.0, tok_per_s=len(out) / dt)

    def clear(self):
        self.history = []
        self.e.reset()
