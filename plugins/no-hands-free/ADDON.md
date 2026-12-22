Keeps AirPods and other Bluetooth headphones in full quality during calls. Your iPhone's mic is used instead of theirs.

Bluetooth can't normally play in full quality and use the headphones' mic at the same time. Discord picks the mic, so everything you hear in a call sounds like an old phone line. This plugin picks the sound. Keep your iPhone where it can hear you.

## Test your mic

In the plugin's settings, tap **Test your mic** and talk when it says so. It records 5 seconds through Discord, the way a call does, and plays them back. It also says which mic was used.

## Use the AirPods mic (experimental)

iOS 26 can record from some AirPods in high quality while they play in high quality. Turn this on to try it in calls. If iOS doesn't allow it, your iPhone's mic is used, as without the setting.

- It needs iOS 26 or newer and AirPods 4, AirPods Pro 2, AirPods Max 2 or newer.
- [Apple doesn't support it in the EU](https://developer.apple.com/documentation/avfaudio/avaudiosession/categoryoptions-swift.struct/bluetoothhighqualityrecording).
- Apple says it can add a delay to your voice, and doesn't recommend it for calls.

This setting hasn't been tried on a real iPhone yet. **Test your mic** shows whether it works on yours.

## Good to know

- Join calls after connecting your headphones. If they connect during a call, leave and join again.
- Turn the plugin off when you call through a Bluetooth speaker or a car. iOS's echo cancellation is off in these calls, so others would hear themselves.
- Sound arrives slightly later than in hands-free mode.
- Voice messages still use your headphones' mic.
- Voice Isolation doesn't work in these calls. If you picked it in Control Center, the plugin keeps Krisp on instead.

## If it says "Back to hands-free"

iOS didn't play the call in full quality, so the plugin went back to how Discord does it. One thing to try: in Discord, open **Settings**, then **Notifications**, and turn off **Integrate calls with Phone app**. Your calls then stop being handled as phone calls, which can affect where iOS plays them. They also stop ringing like phone calls.

`/audio-status` shows where sound goes right now. Only you see the answer.

## Settings

- **Show messages**. Tells you when full quality is on, and when a call needs rejoining. On by default.
- **Use in every call**. Also covers headphones that connect during a call, so you don't need to rejoin. On the loudspeaker, others may hear an echo. Off by default.
- **Use the AirPods mic**. See above. Off by default.
