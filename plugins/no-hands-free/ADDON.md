Discord puts Bluetooth headphones in hands-free mode during calls, and everything sounds like an old phone line. This keeps them in full quality and uses your iPhone's mic instead.

Tested on an iPhone 13 Pro (iOS 26.5) with AirPods Pro 3.

## Caveats

- Your iPhone's mic is used, so keep it close to you.
- Echo suppression probably* doesn't work. With headphones that's fine, but on the loudspeaker, a Bluetooth speaker or in a car others may hear themselves. Turn the plugin off there.
- Krisp works. Standard noise suppression and automatic gain control probably* don't. Apple's Voice Isolation doesn't.
- Sound is a bit more delayed than in hands-free mode.
- Connect your headphones before you join. If they connect during a call, leave and join again.
- The first call after installing it starts in hands-free for a moment.
- Voice messages still use your headphones' mic.

*Discord's voice engine is built on WebRTC, which on iPhones leaves these three to Apple's voice unit. That unit is also what forces hands-free, so the plugin replaces it. Discord's engine is closed source and may handle some of it another way, so I can't say for sure.

## Settings

- **Show messages** tells you when full quality is on and when to rejoin. On by default.
- **Use in every call** also covers headphones that connect during a call. On the loudspeaker, others may hear an echo. Off by default.
- **Use the AirPods mic** is experimental. It needs iOS 26 and AirPods 4, AirPods Pro 2, AirPods Max 2 or newer. Apple doesn't support it in the EU, and says it can delay your voice. In my test in the EU it kept using the iPhone's mic. Outside the EU it's untested. Off by default.
- **Test your mic** records 5 seconds and plays them back, so you hear how you sound in calls.

## Problems

If it says "Back to hands-free", turn off **Integrate calls with Phone app** in Discord's notification settings and try again. Calls then stop ringing like phone calls.

`/audio-status` shows where the sound is going. Add it to bug reports.
