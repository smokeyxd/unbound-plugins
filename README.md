# Unbound plugins

Plugins for [Unbound](https://unbound.rip), a Discord mod for iPhone and Android.

## No Hands Free

Keeps AirPods and other Bluetooth headphones in full quality during Discord calls on iPhone, with the iPhone's mic instead of theirs. [What to know before using it](plugins/no-hands-free/ADDON.md).

> Not tried on an iPhone yet. So far it runs against a simulated one, built from Apple's documentation.

### Install

1. In Unbound, open **Plugins**, tap **+**, then **Install from URL**.
2. Paste this link:

   ```
   https://raw.githubusercontent.com/smokeyxd/unbound-plugins/main/plugins/no-hands-free/dist/manifest.json
   ```

3. Turn the plugin on and allow direct native access. It needs that to reach iOS's audio system.

It needs version 1.5.0 or newer of the Unbound loader.

### How it works

Two things put headphones in hands-free mode, and changing only one isn't enough:

1. Discord sets its audio session to voice chat mode and allows Bluetooth hands-free. The plugin changes those requests to the default mode with A2DP, the full quality profile.
2. Discord records through Apple's voice processing unit, and iOS treats any app using it as being in voice chat mode. The plugin hands Discord the plain RemoteIO unit instead, for that call only.

Once a call connects, the plugin checks where iOS really plays it. If that isn't the headphones in full quality, it allows hands-free again.

Outside calls nothing is changed.

## Development

```sh
bun install
bun run build
bun run check
bun run test
```

Build before testing: one test runs the built file. `dist` is committed because the install link points into it.

`rollup-plugin-swc3` is pinned to 0.12.2. With 0.12.3, `ubd build` removes the whole plugin from the built file without an error.
