const test = require('brittle')
const failure = require('../lib/failure')

// NsdManager failure codes
const INTERNAL_ERROR = 0
const ALREADY_ACTIVE = 3
const MAX_LIMIT = 4
const OPERATION_NOT_RUNNING = 5
const BAD_PARAMETERS = 6
const PERMISSION_DENIED = 7

test('a permission denied failure is LOCAL_NETWORK_DENIED', (t) => {
  for (const code of ['BROWSE_FAILED', 'ADVERTISE_FAILED']) {
    const err = failure(PERMISSION_DENIED, code, 'Failed with NsdManager error 7')

    t.is(err.code, 'LOCAL_NETWORK_DENIED', code)
    t.is(err.message, 'LOCAL_NETWORK_DENIED: Failed with NsdManager error 7')
  }
})

test('other failures keep the code given', (t) => {
  const errorCodes = [
    INTERNAL_ERROR,
    ALREADY_ACTIVE,
    MAX_LIMIT,
    OPERATION_NOT_RUNNING,
    BAD_PARAMETERS
  ]

  for (const errorCode of errorCodes) {
    t.is(failure(errorCode, 'BROWSE_FAILED', 'msg').code, 'BROWSE_FAILED', String(errorCode))
    t.is(failure(errorCode, 'ADVERTISE_FAILED', 'msg').code, 'ADVERTISE_FAILED', String(errorCode))
  }
})
