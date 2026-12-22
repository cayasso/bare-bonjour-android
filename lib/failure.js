const errors = require('./errors')

// NsdManager.FAILURE_PERMISSION_DENIED, from Android 17 or a system update
// before it: the person denied the app local network access.
const PERMISSION_DENIED = 7

// The error for an NsdManager failure code, with code for any but a denial.
module.exports = function failure(errorCode, code, msg) {
  if (errorCode === PERMISSION_DENIED) return errors.LOCAL_NETWORK_DENIED(msg)

  return errors[code](msg)
}
