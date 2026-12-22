# Unbound plugins

Plugins for [Unbound](https://unbound.rip), a Discord mod for iPhone and Android.

## No Hands Free

Keeps AirPods and other Bluetooth headphones in full quality during Discord calls on iPhone, with the iPhone's mic instead of theirs. A mic test in its settings plays back how you sound. [What to know before using it](plugins/no-hands-free/ADDON.md).

> New, and tried on one iPhone so far, an iPhone 13 Pro with iOS 26.5. Full quality works there. Version 1.0.0 crashed Discord when leaving a call; whether 1.0.1 ended that isn't confirmed yet. What 1.1.0 added has only been tried in tests.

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

1. Discord sets its audio session to voice chat mode and allows Bluetooth hands-free. The plugin sets it to the default mode with A2DP, the full quality profile, and then holds it: until the call ends, Discord's own changes to the session do nothing.
2. Discord records through Apple's voice processing unit, and iOS treats any app using it as being in voice chat mode. The plugin hands Discord the plain RemoteIO unit instead, for that call only.

Once a call connects, the plugin checks where iOS really plays it. If that isn't the headphones in full quality, it allows hands-free again.

iOS 26 can also [record from some AirPods in high quality](https://developer.apple.com/documentation/avfaudio/avaudiosession/categoryoptions-swift.struct/bluetoothhighqualityrecording) while they play, though not in the EU. With **Use the AirPods mic** on, the plugin asks for that too, and checks whether iOS did it.

The first call after installing goes through hands-free for a moment, so the plugin can see what else Discord asks for, such as playing along with music.

The mic test records through Discord's own voice engine with this same setup. Discord records Opus in an Ogg file, which not every iOS plays, so the plugin moves it into Apple's CAF format first.

Outside calls and mic tests nothing is changed, and after them the audio session is put back to how it was.

## Development

```sh
bun install
bun run build
bun run check
bun run test
```

Don't hook methods that report an `NSError` with `objc.hook`. The loader (1.13.2) frees that error before the caller gets it. The [crash report](https://github.com/marioparaschiv/unbound/issues/2673) of 1.0.0 points to exactly that.

Build before testing: one test runs the built file. `dist` is committed because the install link points into it.

`rollup-plugin-swc3` is pinned to 0.12.2. With 0.12.3, `ubd build` removes the whole plugin from the built file without an error.
