require('./test/check')
require('./test/failure')

// The rest needs the addon, so an Android device: npm test.
if (Bare.platform === 'android') {
  require('./test/advertiser')
  require('./test/browser')
  require('./test/state')
  require('./test/stress')
  require('./test/teardown')
}

require('./test/exit')
