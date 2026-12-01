import { Band, Head } from '../parts'
import { Icon, Mark, Status } from '../icons'

export function Drift() {
  return <Band id="agent" className="band-half band-drift">
    <Head id="agent" eyebrow="The Evidence agent" title={<>Fix Git drift.<br /> <span className="accent">Keep the proof.</span></>}
      lede={<>When a local repository is one branch short, the agent proposes a branch at the observed commit. The owner approves the request, the assignee creates the branch, and a fresh collector read re-tests the control. <a href="/docs/private-collector#investigate-a-failed-branch-count">Try the local Git workflow</a>.</>} />
    <div className="drift-figure">
      <div className="card drift-card">
        <h3><Icon name="sparkles" className="sparkles" /><span>Investigation<span className="drift-sep">&nbsp;· </span><span className="drift-topic">Local Git</span></span></h3>
        <ol>
          <li><Status kind="fail" label="Failed" /><p><span className="time">2:00&nbsp;AM&nbsp;· </span><b>Observed</b></p><p>2 local branches. Requires at least 3.</p></li>
          <li><span className="step-mark"><Mark name="github" /></span><p><span className="time">2:06&nbsp;AM&nbsp;· </span><b>Proposed</b></p><p>One new branch at commit <code>7d1a42c</code></p></li>
          <li><span className="step-mark avatar tone-blue" aria-hidden="true">SP</span><p><span className="time">2:09&nbsp;AM&nbsp;· </span><b>Approved and assigned</b></p><p>Owner assigns the request to Sam Patel</p></li>
          <li className="drift-single"><span className="step-mark"><Mark name="github" /></span><p><span className="time">9:31&nbsp;AM&nbsp;· </span><b>Branch created locally</b></p></li>
          <li className="drift-done"><Status kind="pass" label="Passing" /><p><span className="time">11:40&nbsp;AM&nbsp;· </span><b>Re-tested</b></p><p>3 branches on a fresh Git read</p></li>
        </ol>
        <p className="drift-foot">Original failure linked to its request and re-test</p>
      </div>
      <p className="drift-diff"><code><ins>+1 local branch</ins>&nbsp;· at 7d1a42c</code></p>
    </div>
  </Band>
}
