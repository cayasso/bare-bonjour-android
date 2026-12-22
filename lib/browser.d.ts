import { EventEmitter, EventMap } from 'bare-events'
import BonjourError from './errors'

export interface BrowserOptions {
  /** `_<service>._udp` or `_<service>._tcp`. */
  type: string
  /**
   * Called with each name as it is found, before it resolves. `false` ignores
   * the name: no resolve, no 'up' and no 'down'.
   */
  filter?: (name: string) => unknown
}

export interface Service {
  name: string
  type: string
  /** The first address, as Android exposes no host name. */
  host: string
  addresses: string[]
  port: number
  txt: { [key: string]: string }
}

export interface BrowserEventMap extends EventMap {
  /** Emitted once a service resolves, and again when its addresses, port or txt change. */
  up: [service: Service]
  down: [service: Pick<Service, 'name' | 'type'>]
  error: [error: BonjourError]
}

export default class Browser extends EventEmitter<BrowserEventMap> {
  /** Check `opts`, throwing a `BonjourError` or `TypeError`, and start browsing at once. */
  constructor(opts: BrowserOptions)

  readonly type: string

  /** Stop browsing. No event is emitted after it. */
  destroy(): void

  [Symbol.dispose](): void
}
