# chocolate-midi-editor

Edit the settings of an M-VAVE Chocolate MIDI foot controller (original model) in the browser.
Runs in Chrome or Edge: no install. The Chocolate Plus is not supported.

## Use

1. Connect the pedal to the PC with USB.
2. Open the page in Chrome and allow MIDI.
3. Click "Backup" before changing anything.

Not made or supported by M-VAVE. Use at your own risk.

## Run locally

`npm install`, then `npm run dev` and open http://127.0.0.1:8788.

## Credits

- SysEx packet format: [Chocolate Studio](https://github.com/matheus3301/chocolate-studio) (MIT, Copyright (c) 2026 Matheus Monteiro and Chocolate Studio contributors)
- Settings layout: based on the captures in [mvave-chocolate-sysex](https://github.com/cbix/mvave-chocolate-sysex), checked on the pedal

## License

MIT, Copyright (c) 2026 Yudai Kobayashi. See LICENSE.
