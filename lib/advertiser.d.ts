import { EventEmitter, EventMap } from 'bare-events'
import BonjourError from './errors'

export interface AdvertiserOptions {
  /** `_<service>._udp` or `_<service>._tcp`. */
  type: string
  /** At most 63 bytes of UTF-8. */
  name: string
  port: number
  /** String values, at most 255 bytes per `key=value` entry. */
  txt?: { [key: string]: string }
}

export interface AdvertiserEventMap extends EventMap {
  /** Emitted with the final name each time the system registers the service. */
  advertise: [name: string]
  error: [error: BonjourError]
}

export default class Advertiser extends EventEmitter<AdvertiserEventMap> {
  /** Check `opts`, throwing a `BonjourError`, and start advertising at once. */
  constructor(opts: AdvertiserOptions)

  readonly type: string
  /** The registered name, which the system may change on a conflict. */
  readonly name: string
  readonly port: number
  readonly txt: { [key: string]: string }

  /** Stop advertising. No event is emitted after it. */
  destroy(): void

  [Symbol.dispose](): void
}
