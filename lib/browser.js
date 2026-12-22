const EventEmitter = require('bare-events')
const binding = require('../binding')
const errors = require('./errors')
const failure = require('./failure')
const { checkType, checkFunction } = require('./check')

module.exports = class Browser extends EventEmitter {
  constructor(opts = {}) {
    super()

    const { type, filter } = opts

    checkType(type, 'type')
    if (filter !== undefined) checkFunction(filter, 'filter')

    this.type = type

    this._filter = filter
    this._handle = null
    this._destroyed = false

    try {
      this._handle = binding.browserInit(
        this,
        this._onup,
        this._ondown,
        this._onfail,
        this._onfound,
        type,
        filter !== undefined
      )
    } catch (err) {
      const error = errors[err.code](err.message)

      queueMicrotask(() => {
        if (!this._destroyed) this.emit('error', error)
      })
    }
  }

  destroy() {
    if (this._destroyed) return

    if (this._handle !== null) binding.destroy(this._handle)

    this._destroyed = true
  }

  [Symbol.dispose]() {
    this.destroy()
  }

  [Symbol.for('bare.inspect')]() {
    return {
      __proto__: { constructor: Browser },
      type: this.type
    }
  }

  // Asks the filter before Android resolves the name, as false ignores it.
  _onfound(name) {
    const keep = this._filter(name) !== false

    if (this._destroyed) return

    binding.browserFound(this._handle, name, keep)
  }

  _onup(name, addresses, port, keys, values) {
    const txt = {}

    for (let i = 0; i < keys.length; i++) txt[keys[i]] = values[i]

    this.emit('up', { name, type: this.type, host: addresses[0], addresses, port, txt })
  }

  _ondown(name) {
    this.emit('down', { name, type: this.type })
  }

  _onfail(errorCode) {
    this.emit(
      'error',
      failure(errorCode, 'BROWSE_FAILED', 'Discovery failed with NsdManager error ' + errorCode)
    )
  }
}
