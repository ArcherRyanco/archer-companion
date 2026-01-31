# 🎯 Archer - Clawdbot macOS Companion

A native macOS app for monitoring and interacting with your Clawdbot gateway.

## Features

- **Session monitoring** - View all active sessions (main, sub-agents, cron jobs)
- **Heartbeat filtering** - Toggle to hide routine heartbeat sessions
- **Chat view** - See message history for any session
- **Send messages** - Interact with sessions directly
- **File upload** - Drag & drop or select files to send
- **Tailscale-friendly** - Connects securely over your private network

## Building

### Prerequisites

1. **Rust** - Install from https://rustup.rs/
2. **Node.js** - v18+ recommended
3. **Xcode Command Line Tools** - `xcode-select --install`

### Build Steps

```bash
# Clone or navigate to the project
cd ~/clawd/apps/archer-companion

# Install dependencies
npm install

# Development mode (hot reload)
npm run tauri dev

# Build for production
npm run tauri build
```

The built app will be in `src-tauri/target/release/bundle/macos/Archer.app`

## Configuration

On first launch, you'll need to configure:

1. **Gateway URL** - Default: `ws://100.119.207.52:18789` (your Tailscale IP)
2. **Gateway Token** - Find in `~/.clawdbot/clawdbot.json` under `gateway.auth.token`

Settings are saved locally and auto-connect on future launches.

## Security

- Connects only to your configured gateway URL
- Token stored locally in browser localStorage (within the app sandbox)
- Uses Tauri's strict CSP to prevent external connections
- All communication happens over your Tailscale network

## Troubleshooting

### Can't connect to gateway

1. Make sure Clawdbot gateway is running: `clawdbot gateway status`
2. Verify you're on the same Tailscale network
3. Check the gateway token matches your config

### App won't build

1. Make sure Rust is installed: `rustc --version`
2. Update Rust: `rustup update`
3. Clean and retry: `rm -rf src-tauri/target && npm run tauri build`

## Development

```bash
# Run in dev mode
npm run tauri dev

# Type check
npm run build

# Format Rust code
cd src-tauri && cargo fmt

# Check Rust code
cd src-tauri && cargo clippy
```
