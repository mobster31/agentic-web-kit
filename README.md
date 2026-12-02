# Open Agentic Web Kit

A browser demo for validating and running declarative agent networks. It uses synthetic venue data and runs an open model on your device. No account, API key or payment is needed to run it.

- [Open the HTTPS demo](https://mobster31.github.io/agentic-web-kit/public-demo/)
- [Read the published agent manifest](https://mobster31.github.io/agentic-web-kit/public-demo/agent-manifest.json)

The demo loads its manifest before running a selected network. It shows the browser's execution trace and keeps a separate confirmation step for actions that change demo state. The peer hosts public JSON artifacts. Execution stays in the caller's browser.

The declared graph orders tool calls. [MiniLM](https://huggingface.co/Xenova/all-MiniLM-L6-v2) ranks the original records by relevance to the visitor's question via WebAssembly. The model weights are about 23 MB. Inference stays on the device. The simulator covers the same visit workflow and powers the diagnostics without downloading a model.

The runtime treats remote definitions as data and rejects executable tool declarations. Compatibility with the contest's reference runtime remains unverified.

Licensed under MIT. See [LICENSE](LICENSE).
