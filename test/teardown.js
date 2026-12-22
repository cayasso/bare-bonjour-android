const test = require('brittle')
const Advertiser = require('../lib/advertiser')
const Browser = require('../lib/browser')
const { isCI, TYPE, uniqueName, once } = require('./helpers')

const opts = { skip: isCI, timeout: 20000 }

test('destroy from inside an event, with more queued', opts, async (t) => {
  const ad = new Advertiser({ type: TYPE, name: uniqueName(), port: 4000 })

  const witness = new Browser({ type: TYPE })
  t.teardown(() => witness.destroy())

  await once(witness, 'up', (service) => service.name === ad.name)

  const browser = new Browser({ type: TYPE })

  await new Promise((resolve) => {
    browser.on('up', (service) => {
      if (service.name !== ad.name) return

      browser.destroy()
      ad.destroy()
      resolve()
    })
  })

  await once(witness, 'down', (service) => service.name === ad.name)

  t.pass('survived destroy with callbacks in flight')
})

// Runs last: the runtime tears these down at exit.
test('runtime tears down with live handles', opts, async (t) => {
  const ad = new Advertiser({ type: TYPE, name: uniqueName(), port: 4000 })
  const browser = new Browser({ type: TYPE })

  await once(browser, 'up', (service) => service.name === ad.name)

  t.pass('left an advertiser and a browser to the runtime')
})
