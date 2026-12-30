import { TRUST } from '@/content/landing'
import { keepWhole } from './keep-whole'
import { SiteLinkAnchor } from './site-link'

/**
 * Where the trust sits, under the who-sees-what table: what holds by design,
 * and what whoever runs a deployment decides, as two short lists, then the one
 * caveat and the design's risks for the detail. `#trust` lands here.
 */
export function TrustLedger() {
  return (
    <div className="wrap cols ledger" id="trust">
      <div className="col-a">
        <h3>
          <i aria-hidden="true" />
          {keepWhole(TRUST.holds.title)}
        </h3>
        <ul>
          {TRUST.holds.items.map((item) => (
            <li key={item}>{keepWhole(item)}</li>
          ))}
        </ul>
      </div>
      <div className="col-b">
        <h3>
          <i aria-hidden="true" />
          {keepWhole(TRUST.operator.title)}
        </h3>
        <ul>
          {TRUST.operator.items.map((item) => (
            <li key={item}>{keepWhole(item)}</li>
          ))}
        </ul>
      </div>
      <div className="ledger-foot">
        <p className="qual">
          <span>{keepWhole(TRUST.qualifier)}</span>
        </p>
        <p>
          <SiteLinkAnchor className="link" link={TRUST.link} />
        </p>
      </div>
    </div>
  )
}
