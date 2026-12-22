const EventEmitter = require('bare-events')
const binding = require('../binding')
const errors = require('./errors')
const failure = require('./failure')
const { checkType, checkName, checkPort, checkTxt } = require('./check')

module.exports = class Advertiser extends EventEmitter {
  constructor(opts = {}) {
    super()

    const { type, name, port, txt = {} } = opts

    checkType(type, 'type')
    checkName(name, 'name')
    checkPort(port, 'port')
    checkTxt(txt, 'txt')

    this.type = type
    this.name = name
    this.port = port
    this.txt = txt

    this._handle = null
    this._destroyed = false

    try {
      this._handle = binding.advertiserInit(
        this,
        this._onregister,
        this._onfail,
        type,
        name,
        port,
        Object.keys(txt),
        Object.values(txt)
      )
    } catch (err) {
      if (err.code === 'INVALID_TXT') throw errors.INVALID_TXT(err.message)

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
      __proto__: { constructor: Advertiser },
      type: this.type,
      name: this.name,
      port: this.port,
      txt: this.txt
    }
  }

  _onregister(name) {
    this.name = name
    this.emit('advertise', name)
  }

  _onfail(errorCode) {
    this.emit(
      'error',
      failure(
        errorCode,
        'ADVERTISE_FAILED',
        'Registration failed with NsdManager error ' + errorCode
      )
    )
  }
}
