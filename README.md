# Open Agentic Web Kit

A browser demo for validating and running declarative agent networks. It uses synthetic venue data and a deterministic simulator. No account, API key or payment is needed to run it.

- [Open the HTTPS demo](https://mobster31.github.io/agentic-web-kit/public-demo/)
- [Read the published agent manifest](https://mobster31.github.io/agentic-web-kit/public-demo/agent-manifest.json)

The demo loads its manifest before running a selected network. It shows the browser's execution trace and keeps a separate confirmation step for actions that change demo state. The peer hosts public JSON artifacts. Execution stays in the caller's browser.

The simulator makes the tour reproducible. Compatibility with the reference runtime and live inference are not claimed. The runtime treats remote definitions as data and rejects executable tool declarations.

Licensed under MIT. See [LICENSE](LICENSE).
