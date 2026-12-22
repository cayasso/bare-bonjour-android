module.exports = async function after({ device }, toggle) {
  toggle.stopped = true

  // Ends any wait in test/before.js for a line the run never logged
  await device.shell('log', ['bare-bonjour-wifi-off'])
  await device.shell('log', ['bare-bonjour-wifi-on'])

  await toggle.done

  await device.shell('cmd', ['wifi', 'set-wifi-enabled', 'enabled'])

  if (toggle.error) throw toggle.error
}
