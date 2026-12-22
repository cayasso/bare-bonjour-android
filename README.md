# bare-bonjour-android

Android DNS-SD (Bonjour) bindings for Bare, on `NsdManager`. Most apps use it through [`bare-bonjour`](https://github.com/cayasso/bare-bonjour).

```
npm i github:cayasso/bare-bonjour-android
```

## Usage

```js
const { Advertiser, Browser } = require('bare-bonjour-android')

const browser = new Browser({ type: '_myapp._udp' })

browser.on('up', (service) => {
  // { name, type, host: '192.168.1.20', addresses: ['192.168.1.20'], port, txt: { tag: 'a1b2' } }
})

browser.on('down', (service) => {
  // { name, type }
})

browser.on('error', (err) => {
  console.error(err.code, err.message)
})

const ad = new Advertiser({ type: '_myapp._udp', name: 'a1b2c3', port: 4000, txt: { tag: 'a1b2' } })

ad.on('advertise', (name) => {
  // Registered under name, which ad.name holds too
})

ad.on('error', (err) => {
  console.error(err.code, err.message)
})

ad.destroy()
browser.destroy()
```

## API

`new Advertiser({ type, name, port, txt })` and `new Browser({ type, filter })` work like the advertisements and browsers of [`bare-bonjour`](https://github.com/cayasso/bare-bonjour#api), with `type` in full, as in `_myapp._udp`. Used directly, a browser reports every address the system resolved: `bare-bonjour` adds the address checks, the limits, and suspend and resume. Errors are `BonjourError`s, also exported here; a `filter` that isn't a function throws a `TypeError`.

Both keep going over any network that carries mDNS: Wi-Fi, Ethernet, Bluetooth, USB or the device's own hotspot, with or without internet.

## Manifest

```xml
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
<uses-permission android:name="android.permission.CHANGE_WIFI_MULTICAST_STATE" />
<!-- When targeting API 37: request it at runtime before advertising or browsing -->
<uses-permission android:name="android.permission.ACCESS_LOCAL_NETWORK" />
```

## Testing

The tests run on a phone or emulator. Build the addon for it, then run them:

```
bare-make generate --platform android --arch arm64
bare-make build
bare-make install
npm test
```

Use `--arch x64` for the emulator.

## License

Apache-2.0
