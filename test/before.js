module.exports = async function before({ device }) {
  const since = (await device.shell('date', ['+%s.%N'])).trim()

  const toggle = { stopped: false, error: null }

  toggle.done = (async () => {
    await logged(device, since, 'bare-bonjour-wifi-off')

    if (toggle.stopped) return

    await device.shell('cmd', ['wifi', 'set-wifi-enabled', 'disabled'])

    await logged(device, since, 'bare-bonjour-wifi-on')

    await device.shell('cmd', ['wifi', 'set-wifi-enabled', 'enabled'])
  })().catch((err) => {
    toggle.error = err
  })

  return toggle
}

// logcat exits on the first line matching, logged by the app or by test/after.js.
function logged(device, since, line) {
  return device.shell('logcat', ['-v', 'raw', '-T', since, '-m', '1', '-e', line])
}
