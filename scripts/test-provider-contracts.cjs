/*
 * SHAP provider contract tests.
 * These use deterministic fetch doubles: they verify request construction,
 * response parsing and credential isolation, not live provider availability.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const projectRequire = createRequire(path.join(process.cwd(), 'package.json'));
let ts;
try {
  ts = projectRequire('typescript');
} catch {
  const globalRoot = process.env.NODE_PATH?.split(path.delimiter).find(Boolean);
  if (globalRoot) ts = require(path.join(globalRoot, 'typescript'));
  else throw new Error('TypeScript is required. Run npm install before provider contract tests.');
}

const root = process.cwd();
const png = Buffer.alloc(256, 0);
png.set([137, 80, 78, 71, 13, 10, 26, 10], 0);

function loadTypeScript(relativePath, mockEnv, fetchImpl, processEnv = {}) {
  const absolutePath = path.join(root, relativePath);
  const source = fs.readFileSync(absolutePath, 'utf8');
  const compiled = ts.transpileModule(source, {
    fileName: absolutePath,
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
      strict: true,
    },
  });
  const diagnostics = (compiled.diagnostics || []).filter((item) => item.category === ts.DiagnosticCategory.Error);
  assert.equal(diagnostics.length, 0, `${relativePath} must transpile without syntax errors`);
  const module = { exports: {} };
  const sandbox = {
    exports: module.exports,
    module,
    Buffer,
    FormData,
    Blob,
    Headers,
    Response,
    Request,
    ReadableStream,
    TextEncoder,
    TextDecoder,
    AbortSignal,
    URL,
    console,
    setTimeout,
    clearTimeout,
    fetch: fetchImpl,
    process: { env: processEnv },
    require(id) {
      if (id === 'server-only') return {};
      if (id === '@/lib/server/env') return mockEnv;
      return projectRequire(id);
    },
  };
  vm.runInNewContext(compiled.outputText, sandbox, { filename: relativePath, timeout: 5000 });
  return module.exports;
}

function testGroqUsesExistingEnvironmentNames() {
  const envModule = loadTypeScript('lib/server/env.ts', {}, async () => new Response(), {
    XAI_API_KEY: 'groq-secret-kept-in-existing-variable',
    XAI_MODEL: 'grok-4.7',
  });
  assert.equal(envModule.serverEnv.chat.apiKey, 'groq-secret-kept-in-existing-variable');
  assert.equal(envModule.serverEnv.chat.baseUrl, 'https://api.groq.com/openai/v1');
  assert.equal(envModule.serverEnv.chat.model, 'openai/gpt-oss-120b', 'legacy xAI model IDs must not be sent to Groq');
  assert.equal(envModule.serverEnv.chat.protocol, 'groq-responses');
  assert.equal(envModule.serverEnv.chat.visionModel, 'qwen/qwen3.8-27b');

  const defaults = loadTypeScript('lib/server/env.ts', {}, async () => new Response(), {
    XAI_API_KEY: 'groq-secret-kept-in-existing-variable',
  });
  assert.equal(defaults.serverEnv.chat.model, 'openai/gpt-oss-120b');
  assert.equal(defaults.serverEnv.chat.apiKey, 'groq-secret-kept-in-existing-variable');
}

async function testGroqResponses() {
  const secret = 'groq-test-secret-never-return-this';
  const env = {
    serverEnv: { chat: { apiKey: secret, baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b', protocol: 'groq-responses', visionModel: 'qwen/qwen3.8-27b', timeoutMs: 30000, maxOutputTokens: 1024 } },
  };
  let captured;
  const mocked = async (url, init) => {
    captured = { url: String(url), init };
    return Response.json({
      id: 'resp_test_123', model: 'openai/gpt-oss-120b', status: 'completed', output_text: 'Hello from Groq',
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Hello from Groq' }] }],
      usage: { input_tokens: 12, output_tokens: 7, total_tokens: 19 },
    });
  };
  const chat = loadTypeScript('lib/server/providers/chat.ts', { serverEnv: env.serverEnv }, mocked);
  assert.equal(chat.chatApiReady(), true);
  const response = await chat.createGroqResponse({
    inputItems: [{ role: 'user', content: 'Hello' }],
    tools: [{ type: 'function', function: { name: 'search_assets', description: 'Search assets', parameters: { type: 'object', properties: {} } } }],
  });
  assert.equal(captured.url, 'https://api.groq.com/openai/v1/responses');
  assert.equal(captured.init.headers.get('authorization'), `Bearer ${secret}`);
  assert.equal(captured.init.headers.get('content-type'), 'application/json');
  const payload = JSON.parse(captured.init.body);
  assert.equal(payload.model, 'openai/gpt-oss-120b');
  assert.equal(Object.hasOwn(payload, 'store'), false, 'Groq request must omit the unsupported store field');
  assert.equal(Object.hasOwn(payload, 'include'), false, 'Groq request must omit the unsupported include field');
  assert.equal(payload.parallel_tool_calls, false);
  assert.equal(payload.tools[0].name, 'search_assets');
  assert.equal(response.outputText, 'Hello from Groq');
  assert.equal(response.usage.total_tokens, 19);
  assert.equal(JSON.stringify(response).includes(secret), false, 'the credential must not appear in provider output');

  const rejected = loadTypeScript('lib/server/providers/chat.ts', { serverEnv: env.serverEnv }, async () =>
    new Response(JSON.stringify({ error: { message: 'Unsupported parameter: include' } }), { status: 400, headers: { 'content-type': 'application/json' } }));
  await assert.rejects(
    () => rejected.createGroqResponse({ inputItems: [{ role: 'user', content: 'Hello' }] }),
    (error) => error.status === 400 && /Unsupported parameter: include/.test(error.message),
    'Groq 400 error detail must be preserved for diagnosis',
  );

  let streamRequest;
  const streamFetch = async (url, init) => {
    streamRequest = { url: String(url), init };
    const frames = [
      { type: 'response.output_text.delta', delta: 'Hello ' },
      { type: 'response.output_text.delta', delta: 'stream' },
      { type: 'response.completed', response: { id: 'resp_stream', model: 'openai/gpt-oss-120b', usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5 } } },
    ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
    return new Response(frames, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  const streamingChat = loadTypeScript('lib/server/providers/chat.ts', { serverEnv: env.serverEnv }, streamFetch);
  const streamed = await streamingChat.streamChatCompletion({ messages: [{ role: 'user', content: 'Say hello' }] });
  const text = await streamed.text();
  assert.equal(streamRequest.url, 'https://api.groq.com/openai/v1/responses');
  const streamPayload = JSON.parse(streamRequest.init.body);
  assert.equal(streamPayload.model, 'openai/gpt-oss-120b');
  assert.equal(Object.hasOwn(streamPayload, 'store'), false);
  assert.equal(Object.hasOwn(streamPayload, 'include'), false);
  assert.match(text, /Hello /);
  assert.match(text, /stream/);
  assert.match(text, /\[DONE\]/);
  assert.match(text, /"total_tokens":5/);
}

async function testGroqVisionRoutingAndBrowserSearch() {
  const env = { serverEnv: { chat: { apiKey: 'test-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b', visionModel: 'qwen/qwen3.8-27b', protocol: 'groq-responses', timeoutMs: 30000, maxOutputTokens: 1024 } } };
  let imageRequest;
  const imageFetch = async (url, init) => {
    imageRequest = { url: String(url), payload: JSON.parse(init.body) };
    const events = [
      { type: 'response.output_text.delta', delta: 'I can see the image.' },
      { type: 'response.completed', response: { id: 'vision-1', model: 'qwen/qwen3.8-27b' } },
    ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
    return new Response(events, { headers: { 'content-type': 'text/event-stream' } });
  };
  const vision = loadTypeScript('lib/server/providers/chat.ts', { serverEnv: env.serverEnv }, imageFetch);
  const imageStream = await vision.streamChatCompletion({ messages: [{ role: 'user', content: [{ type: 'text', text: 'Describe this' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] }] });
  assert.match(await imageStream.text(), /I can see the image/);
  assert.equal(imageRequest.url, 'https://api.groq.com/openai/v1/responses');
  assert.equal(imageRequest.payload.model, 'qwen/qwen3.8-27b', 'image messages must use the configured vision model');
  assert.equal(imageRequest.payload.input[0].content[1].type, 'input_image');
  assert.equal(imageRequest.payload.input[0].content[1].detail, 'auto');

  // Groq's three-image limit applies to the entire conversation, including history.
  let boundedImageRequest;
  const boundedImageFetch = async (url, init) => {
    boundedImageRequest = { url: String(url), payload: JSON.parse(init.body) };
    const events = [
      { type: 'response.output_text.delta', delta: 'I can inspect the latest images.' },
      { type: 'response.completed', response: { id: 'vision-bounded', model: 'qwen/qwen3.8-27b' } },
    ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
    return new Response(events, { headers: { 'content-type': 'text/event-stream' } });
  };
  const boundedVision = loadTypeScript('lib/server/providers/chat.ts', { serverEnv: env.serverEnv }, boundedImageFetch);
  const imagePart = (label) => ({ type: 'image_url', image_url: { url: `data:image/png;base64,${label}` } });
  await boundedVision.streamChatCompletion({ messages: [
    { role: 'user', content: [{ type: 'text', text: 'Earlier image A' }, imagePart('A'), imagePart('B')] },
    { role: 'assistant', content: 'I saw the earlier images.' },
    { role: 'user', content: [{ type: 'text', text: 'Current images' }, imagePart('C'), imagePart('D'), imagePart('E')] },
  ] });
  const sentImages = boundedImageRequest.payload.input.flatMap((message) => Array.isArray(message.content) ? message.content.filter((part) => part.type === 'input_image') : []);
  assert.equal(sentImages.length, 3, 'Groq request must never contain more than three images total');
  assert.deepEqual(sentImages.map((part) => part.image_url), ['data:image/png;base64,C', 'data:image/png;base64,D', 'data:image/png;base64,E'], 'newest/current-turn images must be prioritised');

  let searchRequest;
  const searchFetch = async (url, init) => {
    searchRequest = { url: String(url), payload: JSON.parse(init.body) };
    return Response.json({ choices: [{ message: { content: 'Chopa Sahib is ambiguous; here is what sources say.' } }], usage: { prompt_tokens: 10, completion_tokens: 12, total_tokens: 22 } });
  };
  const search = loadTypeScript('lib/server/providers/chat.ts', { serverEnv: env.serverEnv }, searchFetch);
  const searchStream = await search.streamChatCompletion({ messages: [{ role: 'system', content: 'Use sources.' }, { role: 'user', content: 'Who is Chopa Sahib?' }], webSearch: true });
  const searchText = await searchStream.text();
  assert.equal(searchRequest.url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(searchRequest.payload.tools[0].type, 'browser_search');
  assert.equal(searchRequest.payload.tool_choice, 'required');
  assert.equal(searchRequest.payload.stream, false, 'browser search uses documented non-streaming mode and SHAP re-emits its answer as SSE');
  assert.match(searchText, /Chopa Sahib is ambiguous/);
  assert.match(searchText, /\[DONE\]/);
}

async function testCloudflareFlux() {
  const secret = 'cf-test-secret-never-return-this';
  const env = {
    serverEnv: { image: { apiKey: secret, accountId: 'cf-account-123', baseUrl: 'https://api.cloudflare.com/client/v4', model: '@cf/black-forest-labs/flux-2-klein-4b', protocol: 'cloudflare-workers-ai', timeoutMs: 30000 } },
    imageConfigured: () => true,
  };
  const calls = [];
  const mocked = async (url, init) => {
    calls.push({ url: String(url), init });
    return Response.json({ success: true, result: { image: png.toString('base64') } });
  };
  const image = loadTypeScript('lib/server/providers/image.ts', env, mocked);
  assert.equal(image.imageApiReady(), true);
  const generated = await image.generateImages({ prompt: 'A calm modern library', width: 1024, height: 1024, count: 1 });
  assert.equal(generated.length, 1);
  assert.equal(generated[0].mimeType, 'image/png');
  assert.equal(generated[0].bytes.length, png.length);
  assert.equal(calls[0].url, 'https://api.cloudflare.com/client/v4/accounts/cf-account-123/ai/run/@cf/black-forest-labs/flux-2-klein-4b');
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${secret}`);
  assert.equal(calls[0].init.body.get('prompt'), 'A calm modern library');
  assert.equal(calls[0].init.body.get('width'), '1024');
  assert.equal(calls[0].init.body.get('height'), '1024');
  assert.equal(JSON.stringify(generated).includes(secret), false, 'the credential must not appear in image results');

  await image.editImages({ prompt: 'Make the lighting warmer', references: [{ bytes: png, mimeType: 'image/png', filename: 'reference.png' }], count: 1 });
  assert.equal(calls.length, 2);
  const editFile = calls[1].init.body.get('input_image_0');
  assert.ok(editFile instanceof Blob);
  assert.equal(editFile.type, 'image/png');
  assert.equal(calls[1].init.body.get('prompt'), 'Make the lighting warmer');
}

function testSecurityAndDeploymentSource() {
  const envExample = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
  assert.match(envExample, /^XAI_API_KEY=/m);
  assert.match(envExample, /^XAI_VISION_MODEL=qwen\/qwen3\.8-27b$/m);
  const chatRoute = fs.readFileSync(path.join(root, 'app/api/v1/chat/completions/route.ts'), 'utf8');
  assert.match(chatRoute, /body\.attachments\.length > 3/, 'new chat turns must reject more than three images clearly');
  assert.match(chatRoute, /attachmentRows\.recordset\.slice\(-3\)/, 'history hydration must avoid resending older images');

  assert.doesNotMatch(envExample, /^GROQ_API_KEY=/m, 'the deployment must keep using the existing XAI_API_KEY variable name');
  assert.match(envExample, /^CLOUDFLARE_ACCOUNT_ID=/m);
  assert.match(envExample, /^CLOUDFLARE_API_TOKEN=/m);
  assert.doesNotMatch(envExample, /^NEXT_PUBLIC_.*(?:KEY|TOKEN|PASSWORD|SECRET)=/m);
  const vercel = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  assert.ok(vercel.functions['app/api/queues/agent-run/route.ts'].experimentalTriggers.some((trigger) => trigger.topic === 'shap-agent-runs'));
  assert.ok(fs.existsSync(path.join(root, 'database/postgres/migrations/0006_agent_runtime.sql')));
  assert.ok(fs.existsSync(path.join(root, 'database/postgres/migrations/0007_agent_delegation_waits.sql')));
  assert.ok(fs.existsSync(path.join(root, 'database/postgres/migrations/0008_workspace_operations.sql')));
  for (const route of [
    'app/api/v1/workspaces/route.ts',
    'app/api/v1/workspaces/[id]/switch/route.ts',
    'app/api/v1/workspace/members/route.ts',
    'app/api/v1/workspace/members/[id]/role/route.ts',
    'app/api/v1/workspace/invitations/route.ts',
    'app/api/v1/workspace/invitations/accept/route.ts',
    'app/api/v1/audit/events/route.ts',
    'app/api/v1/usage/summary/route.ts',
    'app/api/v1/notifications/route.ts',
    'app/api/v1/sentinel/approvals/route.ts',
    'app/api/v1/sentinel/approvals/[id]/decision/route.ts',
  ]) assert.ok(fs.existsSync(path.join(root, route)), `Expected implemented route: ${route}`);
  const envSource = fs.readFileSync(path.join(root, 'lib/server/env.ts'), 'utf8');
  const chatSource = fs.readFileSync(path.join(root, 'lib/server/providers/chat.ts'), 'utf8');
  const uiSource = fs.readFileSync(path.join(root, 'components/shap-workspace.tsx'), 'utf8');
  assert.match(chatSource, /browser_search/);
  assert.match(chatSource, /visionModel/);
  assert.match(uiSource, /ReactMarkdown/);
  assert.match(uiSource, /remarkGfm/);
  assert.match(uiSource, /Analyze transcript in Chat/);
  assert.match(uiSource, /Available/);
  assert.doesNotMatch(uiSource, /Connect an API to go live|API connection required|Provider setup required|Add XAI_API_KEY|Add CLOUDFLARE_API_TOKEN/);
  assert.doesNotMatch(uiSource, /{ id: \"video\", label: \"Video\"/);
  assert.doesNotMatch(uiSource, /{ id: \"threeD\", label: \"3D\"/);
  assert.match(envSource, /XAI_API_KEY/);
  assert.match(envSource, /https:\/\/api\.groq\.com\/openai\/v1/);
  assert.match(envSource, /groq-responses/);
  assert.match(envSource, /qwen\/qwen3\.8-27b/);
  assert.match(envSource, /CLOUDFLARE_API_TOKEN/);
  assert.match(envSource, /CLOUDFLARE_ACCOUNT_ID/);
  assert.match(uiSource, /startChatRecording/, 'chat composer must support direct microphone recording');
  assert.match(uiSource, /stopChatRecording/, 'chat composer must stop microphone capture');
  assert.match(uiSource, /api\/v1\/audio\/transcriptions/, 'voice recordings must use the Nova-3 transcription route');
  assert.match(uiSource, /form\.append\("persist", "false"\)/, 'chat voice must be transcribed without requiring a library save');
  assert.match(uiSource, /recorder\.mimeType \|\| "audio\/webm"/, 'voice recordings must preserve the browser-selected codec MIME type');
  assert.match(uiSource, /extensionByMime/, 'voice upload filename extension must match its MIME type');
  assert.match(uiSource, /URL\.revokeObjectURL\(recordedAudio\)/, 'temporary audio preview URLs must be released');
  const audioRoute = fs.readFileSync(path.join(root, 'app/api/v1/audio/transcriptions/route.ts'), 'utf8');
  assert.match(audioRoute, /form\.get\("persist"\) !== "false"/, 'audio route must support ephemeral chat transcription');
}

function testAllSourceSyntax() {
  const files = [];
  function walk(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (['node_modules', '.next', '.git'].includes(entry.name)) continue;
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) files.push(full);
    }
  }
  walk(root);
  const failures = [];
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    const result = ts.transpileModule(source, {
      fileName: file, reportDiagnostics: true,
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.Preserve, strict: true },
    });
    for (const diagnostic of result.diagnostics || []) {
      if (diagnostic.category === ts.DiagnosticCategory.Error) failures.push(`${path.relative(root, file)}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`);
    }
  }
  assert.deepEqual(failures, [], failures.join('\n'));
  console.log(`PASS TypeScript/TSX syntax scan (${files.length} files; no syntax diagnostics)`);
}

(async () => {
  testGroqUsesExistingEnvironmentNames();
  await testGroqResponses();
  await testGroqVisionRoutingAndBrowserSearch();
  await testCloudflareFlux();
  testSecurityAndDeploymentSource();
  testAllSourceSyntax();
  console.log('PASS Groq env-name compatibility, Responses API request, vision routing, browser search and SSE normalization (mocked provider)');
  console.log('PASS Cloudflare FLUX.2 Klein generation/edit multipart contract (mocked provider)');
  console.log('PASS Vercel queue wiring, PostgreSQL migrations 0006–0008, workspace route presence and secret-exposure source guards');
  console.log('NOTE These are deterministic contract tests. Live Groq, Cloudflare, Vercel Queue, Blob and SQL operations still require Preview deployment credentials/services.');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
