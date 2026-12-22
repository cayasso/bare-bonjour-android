const test = require('brittle')
const b4a = require('b4a')
const Advertiser = require('../lib/advertiser')
const Browser = require('../lib/browser')
const { isCI, TYPE, uniqueName, once, openDescriptors } = require('./helpers')

// Lifecycle stress: create and destroy under allocation pressure so GC
// finalizers run interleaved with native teardown. Every third round destroys
// at once, while the system is still starting. Asserts survival and a stable
// descriptor count, not behaviour.

const ROUNDS = 150

// The system allows an app 10 requests in flight
const BATCH = 5

function churn() {
  let keep = null
  for (let i = 0; i < 200; i++) keep = b4a.alloc(65536, i & 0xff)
  return keep
}

test('stress: advertiser new, advertise, destroy', { skip: isCI, timeout: 300000 }, async (t) => {
  const descriptors = openDescriptors()

  for (let i = 0; i < ROUNDS; i += BATCH) {
    const rounds = []

    for (let j = i; j < i + BATCH; j++) rounds.push(round(j))

    await Promise.all(rounds)

    churn()
  }

  t.is(openDescriptors(), descriptors, 'survived ' + ROUNDS + ' rounds, no descriptor left open')

  async function round(i) {
    const ad = new Advertiser({ type: TYPE, name: uniqueName(), port: 4000 })

    if (i % 3 !== 0) await once(ad, 'advertise')

    ad.destroy()
  }
})

test('stress: browser new, up, destroy', { skip: isCI, timeout: 300000 }, async (t) => {
  const ad = new Advertiser({ type: TYPE, name: uniqueName(), port: 4000 })
  t.teardown(() => ad.destroy())

  await once(ad, 'advertise')

  const descriptors = openDescriptors()

  for (let i = 0; i < ROUNDS; i++) {
    const browser = new Browser({ type: TYPE })

    if (i % 3 !== 0) await once(browser, 'up', (service) => service.name === ad.name)

    browser.destroy()

    churn()
  }

  t.is(openDescriptors(), descriptors, 'survived ' + ROUNDS + ' rounds, no descriptor left open')
})
