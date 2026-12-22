const test = require('brittle')
const binding = require('../binding')
const Advertiser = require('../lib/advertiser')
const { isCI, TYPE, uniqueName, once, record, failing } = require('./helpers')

const opts = { skip: isCI, timeout: 20000 }

test('advertiser checks its options', (t) => {
  const good = { type: TYPE, name: 'a1b2c3', port: 4000 }

  t.exception.all(() => new Advertiser({ ...good, type: 'myapp' }), /INVALID_TYPE: type must be/)
  t.exception.all(
    () => new Advertiser({ ...good, name: 'é'.repeat(32) }),
    /INVALID_NAME: name must be/
  )
  t.exception.all(() => new Advertiser({ ...good, port: '80' }), /INVALID_PORT: port must be/)
  t.exception.all(() => new Advertiser({ ...good, txt: { 'a=b': 'c' } }), /INVALID_TXT: txt keys/)
})

test('advertiser throws on a txt record over the 1300 bytes Android allows', (t) => {
  const txt = {}

  for (let i = 0; i < 6; i++) txt['k' + i] = 'x'.repeat(250)

  t.exception.all(
    () => new Advertiser({ type: TYPE, name: uniqueName(), port: 4000, txt }),
    /INVALID_TXT: /
  )
})

test('advertiser fields', opts, (t) => {
  const name = uniqueName()
  const txt = { tag: 'a1b2' }
  const ad = new Advertiser({ type: TYPE, name, port: 4000, txt })
  t.teardown(() => ad.destroy())

  t.is(ad.type, TYPE)
  t.is(ad.name, name)
  t.is(ad.port, 4000)
  t.alike(ad.txt, txt)
  t.absent('peerToPeer' in ad)
})

test('advertise fires with the final name', opts, async (t) => {
  const name = uniqueName()
  const ad = new Advertiser({ type: TYPE, name, port: 4000 })
  t.teardown(() => ad.destroy())

  t.is(await once(ad, 'advertise'), name)
  t.is(ad.name, name)
})

test('two advertisers with the same name end with different names', opts, async (t) => {
  const name = uniqueName()

  const a = new Advertiser({ type: TYPE, name, port: 4001 })
  t.teardown(() => a.destroy())

  const b = new Advertiser({ type: TYPE, name, port: 4002 })
  t.teardown(() => b.destroy())

  const names = await Promise.all([once(a, 'advertise'), once(b, 'advertise')])

  t.alike(names, [a.name, b.name], 'each advertise carries the final name')
  t.not(a.name, b.name)
  t.ok(a.name === name || b.name === name, 'one keeps the name')
})

test('advertiser destroy twice', opts, (t) => {
  const ad = new Advertiser({ type: TYPE, name: uniqueName(), port: 4000 })

  t.execution(() => {
    ad.destroy()
    ad.destroy()
  })
})

test('advertiser destroyed right after new emits nothing', opts, async (t) => {
  const ad = new Advertiser({ type: TYPE, name: uniqueName(), port: 4000 })
  ad.destroy()

  const seen = record(ad)

  // Started after, so its registration comes back after the first one would have
  const witness = new Advertiser({ type: TYPE, name: uniqueName(), port: 4000 })
  t.teardown(() => witness.destroy())

  await once(witness, 'advertise')

  t.alike(seen, [])
})

test('advertiser start failure is emitted as error after new returns', opts, async (t) => {
  const init = binding.advertiserInit
  t.teardown(() => {
    binding.advertiserInit = init
  })

  binding.advertiserInit = failing('SERVICE_UNAVAILABLE')

  const ad = new Advertiser({ type: TYPE, name: uniqueName(), port: 4000 })
  const seen = record(ad)

  t.alike(seen, [], 'not emitted from the constructor')

  const err = await once(ad, 'error')

  t.is(err.code, 'SERVICE_UNAVAILABLE')

  t.execution(() => ad.destroy())
})

test('advertiser destroyed before its start failure emits nothing', opts, async (t) => {
  const init = binding.advertiserInit
  t.teardown(() => {
    binding.advertiserInit = init
  })

  binding.advertiserInit = failing('LOCAL_NETWORK_DENIED')

  const ad = new Advertiser({ type: TYPE, name: uniqueName(), port: 4000 })
  ad.destroy()

  const seen = record(ad)

  await new Promise(queueMicrotask)

  t.alike(seen, [])
})

test('advertiser fails a permission denial as LOCAL_NETWORK_DENIED', opts, async (t) => {
  const ad = new Advertiser({ type: TYPE, name: uniqueName(), port: 4000 })
  t.teardown(() => ad.destroy())

  const err = once(ad, 'error')

  ad._onfail(7) // NsdManager.FAILURE_PERMISSION_DENIED

  t.is((await err).code, 'LOCAL_NETWORK_DENIED')
})
