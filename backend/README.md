# SHAP Python reference assets — not part of the Vercel deployment

The deployed SHAP application is the single Next.js project at the repository root. Its same-origin Route Handlers, Neon PostgreSQL data layer, provider adapters, Vercel Blob storage and Vercel Queue consumer are deployed together through Vercel.

This directory intentionally retains the supplied Python research assets:

- `reference/engine.py` — custom Qwen inference implementation.
- `reference/Shap_Chat_Engine.ipynb` — associated inference notebook.

These files are preserved for future research or for a separately hosted inference endpoint if the user chooses to provide one. They are not imported or executed by Vercel Node.js Functions, and no Python/FastAPI backend is required for the current Vercel-native chat, image or agent paths.

Do not treat this directory as an active deployed backend. The custom PyTorch engine requires a compatible Python/PyTorch runtime, model/tokenizer loading, memory management, GPU/CPU capacity, request authentication, concurrency isolation and a lifecycle supervisor before it can be exposed as a service.
