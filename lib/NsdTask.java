package to.holepunch.bare.bonjour;

import android.content.Context;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.nsd.NsdManager;
import android.os.Build;
import java.util.HashSet;
import java.util.Set;

// Restarts when the last network that carries mDNS drops, so it goes on over
// what is left, such as the device's own hotspot.
abstract class NsdTask extends ConnectivityManager.NetworkCallback {
  final long nativeId;
  final NsdManager manager;
  private final ConnectivityManager connectivity;
  private final Set<Network> networks = new HashSet<>();
  private boolean running = false;
  private boolean stopped = false;

  NsdTask(long nativeId, Context context) {
    this.nativeId = nativeId;
    this.manager = (NsdManager) context.getSystemService(Context.NSD_SERVICE);
    this.connectivity = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
  }

  // Android 17 asks the person, for apps targeting it
  static boolean
  hasLocalNetworkAccess(Context context) {
    return Build.VERSION.SDK_INT < 37
      || context.getApplicationInfo().targetSdkVersion < 37
      || context.checkSelfPermission("android.permission.ACCESS_LOCAL_NETWORK") == PackageManager.PERMISSION_GRANTED;
  }

  public synchronized void
  start() {
    NetworkRequest.Builder request = new NetworkRequest.Builder()
      .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
      .addTransportType(NetworkCapabilities.TRANSPORT_ETHERNET)
      .addTransportType(NetworkCapabilities.TRANSPORT_BLUETOOTH)
      .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) request.addTransportType(NetworkCapabilities.TRANSPORT_USB);

    connectivity.registerNetworkCallback(request.build(), this);

    begin();
    running = true;
  }

  public synchronized void
  stop() {
    stopped = true;

    try {
      connectivity.unregisterNetworkCallback(this);
    } catch (IllegalArgumentException e) {
      // Never registered, as start() threw
    }

    if (running) end();
  }

  @Override
  public synchronized void
  onAvailable(Network network) {
    networks.add(network);
  }

  @Override
  public synchronized void
  onLost(Network network) {
    networks.remove(network);

    if (stopped || !running || !networks.isEmpty()) return;

    end();
    begin();
  }

  abstract void
  begin();

  abstract void
  end();

  static native void
  nativeOnFail(long nativeId, int errorCode);
}
