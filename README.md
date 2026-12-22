# unbound-plugins

Plugins for [Unbound](https://unbound.rip).

## No Hands Free

Stops Discord from putting AirPods and other Bluetooth headphones in hands-free mode during calls. You hear everyone in full quality, and your iPhone's mic is used instead of the one in your headphones. iPhone only.

Read the [caveats](plugins/no-hands-free/ADDON.md#caveats) first, especially if you take calls on a speaker or in a car.

Tested on an iPhone 13 Pro (iOS 26.5) with AirPods Pro 3. The experimental AirPods mic didn't work in the EU, where Apple doesn't support it. It's untested elsewhere.

### Install

It isn't on the Unbound Marketplace yet. While it waits for approval, you can install it with this link:

```
https://raw.githubusercontent.com/smokeyxd/unbound-plugins/main/plugins/no-hands-free/dist/manifest.json
```

1. In Unbound, open **Plugins**, tap **+**, then **Install from URL**.
2. Paste the link.
3. Turn the plugin on and allow direct native access.

It doesn't update by itself this way. To update, paste the link again and restart Discord. It needs Unbound loader 1.5.0 or newer.

### How it works

Discord allows hands-free in calls and records through Apple's voice processing unit, and both make iOS pick hands-free. During a call the plugin only allows A2DP, stops Discord from changing that back, and gives it the plain RemoteIO unit instead.

It makes no network requests. It only saves its settings and the audio options Discord uses in calls. The mic test's recording is deleted after it plays.

## Building

```sh
bun install
bun run build
bun run test
```

- `dist` is committed because the install link points to it.
- `rollup-plugin-swc3` has to stay at 0.12.2. With 0.12.3 the build leaves the plugin out of the file.
