import { Logger } from 'homebridge';
import { SpaNETApi } from './api.js';
import { SpaSnapshot } from './types.js';

export type SpaUpdateListener = (snapshot: SpaSnapshot) => void;
export type SpaUnreachableListener = () => void;

/**
 * How many polls must fail in a row before the spa is reported unreachable. Transient cloud API
 * hiccups are common, so a single failure is not treated as an outage.
 */
const UNREACHABLE_AFTER_FAILURES = 3;

/** How often to poll while HomeKit is actively interacting with the spa. */
const FAST_POLL_INTERVAL_MS = 10 * 1000;

/** How often to poll with no recent HomeKit activity, keeping load on the SpaNET API low. */
const IDLE_POLL_INTERVAL_MS = 10 * 60 * 1000;

/** How long after the last HomeKit interaction the fast poll cadence is kept up. */
const ACTIVITY_WINDOW_MS = 3 * 60 * 1000;

/**
 * Periodically fetches all spa state from the SpaNET API as a single consistent snapshot and
 * pushes it to subscribers. Use this as the source of truth for spa state: read `latest` for
 * on-demand queries, subscribe with onUpdate() for pushed changes, and call requestRefresh()
 * after changing spa state so the next snapshot arrives promptly. Subscribers are told via
 * onUnreachable() when several consecutive polls have failed, and receive a fresh snapshot
 * when contact resumes.
 *
 * Polling adapts to demand to keep load on the SpaNET API low: while HomeKit is interacting with
 * the spa (reported via noteActivity()) polls run frequently, and after a quiet period they fall
 * back to an infrequent keep-alive cadence.
 */
export class SpaPoller {
  /** The most recent successful snapshot, or undefined if the spa has not been reached yet. */
  latest?: SpaSnapshot;

  private timer?: NodeJS.Timeout;
  private refreshTimer?: NodeJS.Timeout;
  private polling = false;
  private started = false;
  private lastActivityAt = 0;
  private lastPollStartedAt = 0;
  private consecutiveFailures = 0;
  private unreachableReported = false;
  private readonly updateListeners: SpaUpdateListener[] = [];
  private readonly unreachableListeners: SpaUnreachableListener[] = [];

  /**
   * @param includeSleepTimers whether to poll the spa's sleep timers, which cost an extra request
   *   per cycle and are reported by an endpoint of their own
   */
  constructor(
    private readonly api: SpaNETApi,
    private readonly spaId: number,
    private readonly log: Logger,
    private readonly includeSleepTimers: boolean,
  ) {}

  onUpdate(listener: SpaUpdateListener): void {
    this.updateListeners.push(listener);
  }

  onUnreachable(listener: SpaUnreachableListener): void {
    this.unreachableListeners.push(listener);
  }

  /**
   * Begin polling, performing an immediate poll. Call stop() to end polling.
   */
  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.poll();
  }

  stop(): void {
    this.started = false;
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (this.refreshTimer !== undefined) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = undefined;
    }
  }

  /**
   * Record that HomeKit is interacting with the spa, keeping the fast poll cadence up. If the
   * poller had fallen back to the idle cadence and the latest snapshot is stale, a poll starts
   * immediately so fresh state arrives promptly.
   */
  noteActivity(): void {
    const wasIdle = !this.activeRecently();
    this.lastActivityAt = Date.now();
    if (this.started && wasIdle && Date.now() - this.lastPollStartedAt >= FAST_POLL_INTERVAL_MS) {
      this.poll();
    }
  }

  /**
   * Schedule an out-of-cycle poll shortly from now. Use after changing spa state so HomeKit
   * reflects the authoritative result quickly. Multiple calls in quick succession coalesce.
   */
  requestRefresh(delayMs = 1500): void {
    this.lastActivityAt = Date.now();
    if (this.refreshTimer !== undefined) {
      clearTimeout(this.refreshTimer);
    }
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined;
      this.poll();
    }, delayMs);
  }

  private activeRecently(): boolean {
    return Date.now() - this.lastActivityAt <= ACTIVITY_WINDOW_MS;
  }

  private scheduleNextPoll(): void {
    if (!this.started) {
      return;
    }
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => this.poll(), this.activeRecently() ? FAST_POLL_INTERVAL_MS : IDLE_POLL_INTERVAL_MS);
  }

  private async poll(): Promise<void> {
    if (this.polling) {
      return;
    }
    this.polling = true;
    this.lastPollStartedAt = Date.now();
    try {
      const [information, dashboard, pumpsAndBlower, lights, sleepTimers] = await Promise.all([
        this.api.information(this.spaId),
        this.api.dashboard(this.spaId),
        this.api.pumpsAndBlower(this.spaId),
        this.api.lightDetails(this.spaId),
        this.includeSleepTimers ? this.api.sleepTimers(this.spaId) : [],
      ]);
      this.latest = { information, dashboard, pumpsAndBlower, lights, sleepTimers };
      if (this.unreachableReported) {
        this.log.info('Contact with the spa has been restored');
      }
      this.consecutiveFailures = 0;
      this.unreachableReported = false;
      for (const listener of this.updateListeners) {
        listener(this.latest);
      }
    } catch (error) {
      this.consecutiveFailures++;
      const message = error instanceof Error ? error.message : String(error);
      if (this.consecutiveFailures < UNREACHABLE_AFTER_FAILURES) {
        this.log.debug('Failed to refresh spa state (attempt %d): %s', this.consecutiveFailures, message);
      } else if (!this.unreachableReported) {
        this.unreachableReported = true;
        this.latest = undefined;
        this.log.warn('Unable to contact the spa after %d attempts, reporting accessories as unreachable: %s',
          this.consecutiveFailures, message);
        for (const listener of this.unreachableListeners) {
          listener();
        }
      }
    } finally {
      this.polling = false;
      this.scheduleNextPoll();
    }
  }
}
