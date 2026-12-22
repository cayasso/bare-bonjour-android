const test = require('brittle')
const Advertiser = require('../lib/advertiser')
const Browser = require('../lib/browser')
const { isCI, TYPE, uniqueName, once } = require('./helpers')

// test/before.js turns Wi-Fi off and on when this test logs the lines below.
test(
  'Wi-Fi off gives down, and Wi-Fi on brings the service back',
  { skip: isCI, timeout: 120000 },
  async (t) => {
    const browser = new Browser({ type: TYPE })
    t.teardown(() => browser.destroy())

    const ad = new Advertiser({ type: TYPE, name: uniqueName(), port: 4000 })
    t.teardown(() => ad.destroy())

    await once(browser, 'up', (service) => service.name === ad.name)

    const down = once(browser, 'down', (service) => service.name === ad.name)

    t.comment('bare-bonjour-wifi-off')

    t.alike(await down, { name: ad.name, type: TYPE }, 'down when Wi-Fi drops')

    const up = once(browser, 'up', (service) => service.name === ad.name)

    t.comment('bare-bonjour-wifi-on')

    t.is((await up).name, ad.name, 'up again when Wi-Fi returns')
  }
)
