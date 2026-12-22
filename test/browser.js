const test = require('brittle')
const binding = require('../binding')
const Advertiser = require('../lib/advertiser')
const Browser = require('../lib/browser')
const { isCI, TYPE, uniqueName, once, record, failing } = require('./helpers')

const opts = { skip: isCI, timeout: 30000 }

test('browser checks its options', (t) => {
  for (const type of [undefined, '_myapp', 'myapp._udp', '_myapp._sctp']) {
    t.exception.all(() => new Browser({ type }), /INVALID_TYPE: type must be/)
  }
})

test('browser fields', opts, (t) => {
  const browser = new Browser({ type: TYPE })
  t.teardown(() => browser.destroy())

  t.is(browser.type, TYPE)
  t.absent('peerToPeer' in browser)
})

test('browser sees a service up with port and txt, then down', opts, async (t) => {
  const browser = new Browser({ type: TYPE })
  t.teardown(() => browser.destroy())

  const ad = new Advertiser({
    type: TYPE,
    name: uniqueName(),
    port: 4000,
    txt: { tag: 'a1b2', empty: '' }
  })
  t.teardown(() => ad.destroy())

  const service = await once(browser, 'up', (service) => service.name === ad.name)

  t.is(service.type, TYPE)
  t.is(service.port, 4000)
  t.alike(service.txt, { tag: 'a1b2', empty: '' })
  t.ok(service.addresses.length > 0, 'has addresses')
  t.is(service.host, service.addresses[0], 'host is the first address')

  const down = once(browser, 'down', (service) => service.name === ad.name)

  ad.destroy()

  t.alike(await down, { name: ad.name, type: TYPE })
})

test('browser keeps UTF-8 in the name and txt', opts, async (t) => {
  const browser = new Browser({ type: TYPE })
  t.teardown(() => browser.destroy())

  const name = uniqueName('Café 😀 ')
  const txt = { note: 'ünïcødé ✓ 😀' }

  const ad = new Advertiser({ type: TYPE, name, port: 4000, txt })
  t.teardown(() => ad.destroy())

  const service = await once(browser, 'up', (service) => service.name === name)

  t.alike(service.txt, txt)
})

test('browser sees two services', opts, async (t) => {
  const browser = new Browser({ type: TYPE })
  t.teardown(() => browser.destroy())

  const a = new Advertiser({ type: TYPE, name: uniqueName(), port: 4001 })
  t.teardown(() => a.destroy())

  const b = new Advertiser({ type: TYPE, name: uniqueName(), port: 4002 })
  t.teardown(() => b.destroy())

  const [first, second] = await Promise.all([
    once(browser, 'up', (service) => service.name === a.name),
    once(browser, 'up', (service) => service.name === b.name)
  ])

  t.is(first.port, 4001)
  t.is(second.port, 4002)
})

test('two browsers see the same service', opts, async (t) => {
  const a = new Browser({ type: TYPE })
  t.teardown(() => a.destroy())

  const b = new Browser({ type: TYPE })
  t.teardown(() => b.destroy())

  const ad = new Advertiser({ type: TYPE, name: uniqueName(), port: 4000 })
  t.teardown(() => ad.destroy())

  const [first, second] = await Promise.all([
    once(a, 'up', (service) => service.name === ad.name),
    once(b, 'up', (service) => service.name === ad.name)
  ])

  t.alike(first, second)
})

test('browser destroy twice', opts, (t) => {
  const browser = new Browser({ type: TYPE })

  t.execution(() => {
    browser.destroy()
    browser.destroy()
  })
})

test('browser destroyed right after new emits nothing', opts, async (t) => {
  const ad = new Advertiser({ type: TYPE, name: uniqueName(), port: 4000 })
  t.teardown(() => ad.destroy())

  await once(ad, 'advertise')

  const browser = new Browser({ type: TYPE })
  browser.destroy()

  const seen = record(browser)

  // Started after, so it finds the service after the first one would have
  const witness = new Browser({ type: TYPE })
  t.teardown(() => witness.destroy())

  await once(witness, 'up', (service) => service.name === ad.name)

  t.alike(seen, [])
})

test('browser emits nothing after destroy', opts, async (t) => {
  const ad = new Advertiser({ type: TYPE, name: uniqueName(), port: 4000 })
  t.teardown(() => ad.destroy())

  const browser = new Browser({ type: TYPE })
  t.teardown(() => browser.destroy())

  const witness = new Browser({ type: TYPE })
  t.teardown(() => witness.destroy())

  await Promise.all([
    once(browser, 'up', (service) => service.name === ad.name),
    once(witness, 'up', (service) => service.name === ad.name)
  ])

  browser.destroy()

  const seen = record(browser)

  const down = once(witness, 'down', (service) => service.name === ad.name)

  ad.destroy()

  await down

  t.alike(seen, [])
})

test('browser start failure is emitted as error after new returns', opts, async (t) => {
  const init = binding.browserInit
  t.teardown(() => {
    binding.browserInit = init
  })

  binding.browserInit = failing('LOCAL_NETWORK_DENIED')

  const browser = new Browser({ type: TYPE })
  const seen = record(browser)

  t.alike(seen, [], 'not emitted from the constructor')

  const err = await once(browser, 'error')

  t.is(err.code, 'LOCAL_NETWORK_DENIED')

  t.execution(() => browser.destroy())
})

test('browser destroyed before its start failure emits nothing', opts, async (t) => {
  const init = binding.browserInit
  t.teardown(() => {
    binding.browserInit = init
  })

  binding.browserInit = failing('SERVICE_UNAVAILABLE')

  const browser = new Browser({ type: TYPE })
  browser.destroy()

  const seen = record(browser)

  await new Promise(queueMicrotask)

  t.alike(seen, [])
})

test('browser fails a permission denial as LOCAL_NETWORK_DENIED', opts, async (t) => {
  const browser = new Browser({ type: TYPE })
  t.teardown(() => browser.destroy())

  const err = once(browser, 'error')

  browser._onfail(7) // NsdManager.FAILURE_PERMISSION_DENIED

  t.is((await err).code, 'LOCAL_NETWORK_DENIED')
})

test('browser resolves more services than it resolves at once', opts, async (t) => {
  // Over the 4 at once, and with the browser under the 10 requests an app had
  // before Android 15, so advertise first
  const ads = []

  for (let i = 0; i < 8; i++) {
    const ad = new Advertiser({ type: TYPE, name: uniqueName(), port: 4000 + i })
    t.teardown(() => ad.destroy())
    ads.push(ad)
  }

  await Promise.all(ads.map((ad) => once(ad, 'advertise')))

  const browser = new Browser({ type: TYPE })
  t.teardown(() => browser.destroy())

  const services = await Promise.all(
    ads.map((ad) => once(browser, 'up', (service) => service.name === ad.name))
  )

  t.alike(
    services.map((service) => service.port),
    ads.map((ad) => ad.port)
  )
})

test('browser checks its filter', (t) => {
  for (const filter of [null, 'name', 1, {}]) {
    t.exception.all(
      () => new Browser({ type: TYPE, filter }),
      /TypeError: filter must be a function/
    )
  }
})

test('browser asks its filter before Android resolves a name', opts, (t) => {
  const { browserInit, browserFound, destroy } = binding
  t.teardown(() => Object.assign(binding, { browserInit, browserFound, destroy }))

  const inits = []
  const answers = []

  binding.browserInit = (...args) => inits.push(args) && 'handle'
  binding.browserFound = (...args) => answers.push(args)
  binding.destroy = () => {}

  const asked = []
  const browser = new Browser({
    type: TYPE,
    filter: (name) => {
      asked.push(name)
      return name === 'skip' ? false : name === 'zero' ? 0 : undefined
    }
  })

  const [, , , , onfound, type, filter] = inits[0]

  t.is(type, TYPE)
  t.is(filter, true, 'Java waits for the filter')

  for (const name of ['skip', 'zero', 'keep']) onfound.call(browser, name)

  t.alike(asked, ['skip', 'zero', 'keep'])
  t.alike(
    answers,
    [
      ['handle', 'skip', false],
      ['handle', 'zero', true],
      ['handle', 'keep', true]
    ],
    'only false ignores a name'
  )

  browser.destroy()

  const plain = new Browser({ type: TYPE })

  t.is(inits[1][6], false, 'without a filter Java resolves at once')

  plain.destroy()
})

test('browser destroyed from its filter answers nothing', opts, (t) => {
  const { browserInit, browserFound, destroy } = binding
  t.teardown(() => Object.assign(binding, { browserInit, browserFound, destroy }))

  const inits = []
  const answers = []

  binding.browserInit = (...args) => inits.push(args) && 'handle'
  binding.browserFound = (...args) => answers.push(args)
  binding.destroy = () => {}

  const browser = new Browser({ type: TYPE, filter: () => browser.destroy() })

  inits[0][4].call(browser, 'name')

  t.alike(answers, [])
})

test('browser never reports a name its filter rejects', opts, async (t) => {
  const skipped = new Advertiser({ type: TYPE, name: uniqueName(), port: 4001 })
  t.teardown(() => skipped.destroy())

  const kept = new Advertiser({ type: TYPE, name: uniqueName(), port: 4002 })
  t.teardown(() => kept.destroy())

  await Promise.all([once(skipped, 'advertise'), once(kept, 'advertise')])

  let asked = null
  const skippedAsked = new Promise((resolve) => {
    asked = resolve
  })

  const browser = new Browser({
    type: TYPE,
    filter: (name) => {
      if (name !== skipped.name) return true

      asked()
      return false
    }
  })
  t.teardown(() => browser.destroy())

  const seen = []

  browser.on('up', (service) => seen.push('up ' + service.name))
  browser.on('down', (service) => seen.push('down ' + service.name))

  await Promise.all([skippedAsked, once(browser, 'up', (service) => service.name === kept.name)])

  skipped.destroy()

  const down = once(browser, 'down', (service) => service.name === kept.name)

  kept.destroy()

  await down

  t.alike(seen, ['up ' + kept.name, 'down ' + kept.name])
})
