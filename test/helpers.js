const os = require('bare-os')
const fs = require('bare-fs')

exports.isCI = !!os.getEnv('CI')

exports.TYPE = '_bbtest._udp'

exports.uniqueName = function uniqueName(prefix = 'bbtest-') {
  return prefix + Math.random().toString(16).slice(2, 10)
}

// Resolves with the first event that passes filter, or rejects with the first
// error. The test's own timeout bounds the wait.
exports.once = function once(emitter, name, filter = () => true) {
  return new Promise((resolve, reject) => {
    emitter.on(name, onevent).on('error', onerror)

    function onevent(value) {
      if (!filter(value)) return

      cleanup()
      resolve(value)
    }

    function onerror(err) {
      cleanup()
      reject(err)
    }

    function cleanup() {
      emitter.off(name, onevent).off('error', onerror)
    }
  })
}

// Records every event emitted from now on.
exports.record = function record(emitter) {
  const seen = []

  for (const name of ['advertise', 'up', 'down', 'error']) {
    emitter.on(name, () => seen.push(name))
  }

  return seen
}

// Stands in for a binding init that cannot start.
exports.failing = function failing(code) {
  return function () {
    const err = new Error('stubbed')
    err.code = code
    throw err
  }
}

exports.openDescriptors = function openDescriptors() {
  return fs.readdirSync('/proc/self/fd').length
}
