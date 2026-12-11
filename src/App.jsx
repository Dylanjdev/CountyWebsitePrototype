import { useEffect, useState } from 'react'
import countyLogo from './assets/lee-logo.avif'
import heroImage from './assets/lee-county-hero.webp'
import { ADOBE_ACCESSIBILITY_HELP_URL, WCAG_21_MANUAL_CHECKS, getAccessibilityGuidance } from './data/accessibilityGuidance'
import { historicalMeetingDocuments } from './data/historicalMeetings'
import { DOCUMENT_BUCKET, initialAuthRedirect, isSupabaseConfigured, supabase } from './lib/supabase'
import './App.css'

const PUBLIC_RECORD_RETENTION_YEARS = 3
const SITE_BASE_PATH = import.meta.env.BASE_URL.replace(/\/+$/, '')
const INVITE_SETUP_STORAGE_KEY = 'lee-county-admin-invite-setup'
const ZONING_PDF_MAX_MB = 50
const ZONING_PDF_MAX_BYTES = ZONING_PDF_MAX_MB * 1024 * 1024
const EMPLOYEE_FORM_PDF_MAX_MB = 25
const EMPLOYEE_FORM_PDF_MAX_BYTES = EMPLOYEE_FORM_PDF_MAX_MB * 1024 * 1024
const SUPERVISOR_IMAGE_MAX_MB = 5
const SUPERVISOR_IMAGE_MAX_BYTES = SUPERVISOR_IMAGE_MAX_MB * 1024 * 1024
const SUPERVISOR_FALLBACK_IMAGE_URL = 'https://static.wixstatic.com/media/0fdb7d_fb33f416b99b4b5badaca03dabd6aa7a~mv2.png/v1/fill/w_146,h_125,al_c,q_85,usm_0.66_1.00_0.01,enc_avif,quality_auto/Lee%20County%202048x1747.png'

function sitePath(value) {
  if (!value?.startsWith('/') || value.startsWith('//')) return value
  return `${SITE_BASE_PATH}${value}` || '/'
}

function routePath(pathname) {
  const relativePath = SITE_BASE_PATH && (pathname === SITE_BASE_PATH || pathname.startsWith(`${SITE_BASE_PATH}/`))
    ? pathname.slice(SITE_BASE_PATH.length)
    : pathname
  return relativePath.replace(/\/+$/, '') || '/'
}

function documentStorageFiles(storagePath) {
  if (!storagePath?.toLowerCase().endsWith('.pdf')) return storagePath ? [storagePath] : []
  return [
    storagePath,
    storagePath.replace(/\.pdf$/i, '-pre-auto-repair.pdf'),
    storagePath.replace(/\.pdf$/i, '-accessibility-report.xlsx'),
    storagePath.replace(/\.pdf$/i, '-accessibility-check.json'),
  ]
}

function invitationNeedsAccountSetup() {
  if (typeof window === 'undefined') return false
  try {
    if (initialAuthRedirect.type === 'invite') window.localStorage.setItem(INVITE_SETUP_STORAGE_KEY, 'pending')
    return window.localStorage.getItem(INVITE_SETUP_STORAGE_KEY) === 'pending'
  } catch {
    return initialAuthRedirect.type === 'invite'
  }
}

function clearInvitationAccountSetup() {
  try {
    window.localStorage.removeItem(INVITE_SETUP_STORAGE_KEY)
  } catch {
    // The dialog can still close when browser storage is unavailable.
  }
}

function AccessibilityRuleHelp({ category, rule }) {
  const statusClass = accessibilityRuleStatusClass(rule.status)
  if (statusClass === 'passed') return null
  const guidance = getAccessibilityGuidance(category, rule.name, rule.status)

  return (
    <details className="accessibility-rule-help">
      <summary>Explain this result and show repair steps</summary>
      <div className="accessibility-rule-help-body">
        <div>
          <h5>What this means</h5>
          <p>{guidance.explanation}</p>
        </div>
        <div>
          <h5>{statusClass === 'failed' ? 'How to fix it' : 'How to review it'}</h5>
          <ol>{guidance.steps.map((step) => <li key={step}>{step}</li>)}</ol>
        </div>
        <p className="accessibility-rule-verify"><strong>Verify:</strong> {guidance.verification}</p>
        <a href={ADOBE_ACCESSIBILITY_HELP_URL} target="_blank" rel="noreferrer">Open Adobe’s complete accessibility repair guide</a>
      </div>
    </details>
  )
}

function accessibilityRuleStatusClass(status) {
  const normalizedStatus = String(status || '').toLowerCase()
  if (normalizedStatus.startsWith('passed')) return 'passed'
  if (normalizedStatus.startsWith('failed')) return 'failed'
  return 'manual'
}

const automaticallyRepairedChecks = [
  { label: 'Primary language', names: ['primary language', 'document language'] },
  { label: 'Document title', names: ['title', 'document title'] },
  { label: 'Tab order', names: ['tab order'] },
]

function normalizeAccessibilityRuleName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

function findAccessibilityRule(sections, names) {
  const normalizedNames = names.map(normalizeAccessibilityRuleName)
  return sections.flatMap((section) => section.rules || [])
    .find((rule) => normalizedNames.includes(normalizeAccessibilityRuleName(rule.name)))
}

function isAutomaticallyRepairedCheck(ruleName) {
  const normalizedName = normalizeAccessibilityRuleName(ruleName)
  return automaticallyRepairedChecks.some((check) => check.names.includes(normalizedName))
}

function AccessibilityRepairResults({ report, onRestore, restoring }) {
  const repair = report.repair || {}
  const hasCheckSummary = ['passed', 'failed', 'needsManualCheck'].some((key) => Object.hasOwn(report.summary, key))
  const failedCount = Number(report.summary.failed) || 0
  const manualCount = Number(report.summary.needsManualCheck) || 0
  const currentState = !hasCheckSummary
    ? { className: 'unknown', title: 'The current check could not be completed', text: 'Review the repaired PDF or restore the original, then run the check again.' }
    : failedCount > 0
      ? { className: 'failed', title: `${failedCount} check${failedCount === 1 ? '' : 's'} still failing`, text: 'Correct the Adobe failures, then complete every Adobe and WCAG 2.1 manual review below.' }
      : manualCount > 0
        ? { className: 'manual', title: 'Automated checks passed; manual review remains', text: `${manualCount} Adobe item${manualCount === 1 ? '' : 's'} and the ${WCAG_21_MANUAL_CHECKS.length} WCAG 2.1 checks below must be verified by a person.` }
        : { className: 'passed', title: 'All Adobe-reported checks currently pass', text: `Complete the ${WCAG_21_MANUAL_CHECKS.length} required WCAG 2.1 checks below, plus keyboard and screen-reader review, before publishing.` }
  const autoFixChecks = automaticallyRepairedChecks.map((check) => {
    const rule = findAccessibilityRule(report.sections, check.names)
    return { ...check, rule, statusClass: rule ? accessibilityRuleStatusClass(rule.status) : 'unknown' }
  })

  return (
    <details className="admin-accessibility-results" open>
      <summary>Review auto-repair changes and accessibility results</summary>
      <div className="admin-accessibility-results-body">
        <div className="admin-accessibility-results-heading">
          <div><p className="eyebrow">Adobe Accessibility Checker</p><h3>{report.title}</h3></div>
          <p>Use this report as a repair checklist. A passed automated check does not by itself prove that a PDF is fully accessible; every manual-review item and the final human tests still need to be completed.</p>
        </div>

        <section className={`accessibility-current-state ${currentState.className}`} aria-label="Current repaired PDF status"><span>Current repaired PDF status</span><strong>{currentState.title}</strong><p>{currentState.text}</p></section>

        {hasCheckSummary && <div className="admin-accessibility-summary" aria-label="Accessibility check summary">
          <div className="passed"><strong>{report.summary.passed || 0}</strong><span>Passed</span></div>
          <div className="failed"><strong>{report.summary.failed || 0}</strong><span>Failed</span></div>
          <div className="manual"><strong>{report.summary.needsManualCheck || 0}</strong><span>Adobe manual</span></div>
        </div>}

        <section className="auto-repair-review" aria-labelledby="auto-repair-review-title">
          <div className="auto-repair-review-heading">
            <div><p className="eyebrow">Auto-repair completed</p><h4 id="auto-repair-review-title">Review the repaired PDF</h4></div>
            <span>Original backed up</span>
          </div>
          <p>Adobe repaired the document structure and the county’s safe document settings before checking the updated PDF again.</p>
          {repair.automaticRepairs?.length > 0 && <div className="auto-repair-applied"><h5>Automatically repaired</h5><ul>{repair.automaticRepairs.map((item) => <li key={item}>{item}</li>)}</ul></div>}
          <div className="auto-repair-verification"><h5>Current status of automatic fixes</h5><ul>{autoFixChecks.map((check) => <li className={check.statusClass} key={check.label}><span aria-hidden="true">{check.statusClass === 'passed' ? '✓' : check.statusClass === 'failed' ? '!' : '?'}</span><div><strong>{check.label}</strong><p>{check.statusClass === 'passed' ? 'Fixed and verified by the post-repair Adobe check.' : check.statusClass === 'failed' ? 'The repair was applied, but Adobe still reports this check as failed.' : check.statusClass === 'manual' ? 'The setting was applied, but Adobe requires manual verification.' : 'Adobe did not return a current result for this check.'}</p></div></li>)}</ul></div>
          <ul>
            <li><strong>Compare both files.</strong><span>Look for missing content, changed layout, incorrect OCR text, or an unexpected reading sequence.</span></li>
            <li><strong>Review structural changes.</strong><span>Inspect headings, lists, tables, figures, links, and the tag tree in Acrobat Pro.</span></li>
            <li><strong>Resolve the remaining results below.</strong><span>Automated repair cannot judge meaning, contrast, complex relationships, or whether alternative text is accurate.</span></li>
          </ul>
          {(repair.originalSignedUrl || repair.repairedSignedUrl) && <><div className="auto-repair-review-actions">{repair.originalSignedUrl && <a href={repair.originalSignedUrl} target="_blank" rel="noreferrer">Open original backup</a>}{repair.repairedSignedUrl && <a href={repair.repairedSignedUrl} target="_blank" rel="noreferrer">Open repaired PDF</a>}</div><p className="auto-repair-link-note">Private comparison links expire after one hour.</p></>}
          {repair.originalPath && repair.outputPath && <div className="auto-repair-restore"><p>The repaired PDF is currently active. If the comparison reveals damage or worse accessibility, restore the private backup.</p><button type="button" onClick={onRestore} disabled={restoring}>{restoring ? 'Restoring…' : 'Restore original PDF'}</button></div>}
        </section>

        <section className="wcag-manual-checks" aria-labelledby="wcag-manual-checks-title">
          <div className="wcag-manual-checks-heading">
            <div><p className="eyebrow">Required human verification</p><h4 id="wcag-manual-checks-title">Complete these WCAG 2.1 checks</h4></div>
            <span>{WCAG_21_MANUAL_CHECKS.length} manual checks</span>
          </div>
          <p>Adobe’s report does not establish these results. A trained reviewer must test each item and record Pass, Fail, or Not applicable in the county’s accessibility record before publication.</p>
          <ul>{WCAG_21_MANUAL_CHECKS.map((check) => <li key={check.criterion}>
            <span className="wcag-manual-status">Manual review</span>
            <div>
              <h5>{check.title} <span>WCAG 2.1 AA · {check.criterion}</span></h5>
              <p><strong>Check:</strong> {check.review}</p>
              <p><strong>Pass when:</strong> {check.verification}</p>
            </div>
          </li>)}</ul>
        </section>

        <section className="accessibility-remediation-workflow" aria-labelledby="accessibility-remediation-title">
          <div><p className="eyebrow">Remediation workflow</p><h4 id="accessibility-remediation-title">Work toward an accessible final PDF</h4></div>
          <ol>
            <li><strong>Compare the repaired PDF with its original backup.</strong> Keep the repair only after checking that content and layout remain correct.</li>
            <li><strong>Correct every failed rule below.</strong> Expand a result for its explanation, Acrobat steps, and verification test.</li>
            <li><strong>Complete every manual review.</strong> Check reading order, alternative-text meaning, color contrast, tables, forms, keyboard access, links, and every WCAG 2.1 item listed above with a person.</li>
            <li><strong>Run Acrobat’s accessibility check again.</strong> Continue until there are no failures or unresolved manual checks.</li>
            <li><strong>Test with people and assistive technology.</strong> At minimum, test keyboard navigation, 200% text resize, 400% reflow, text selection/search, and a screen reader before publishing.</li>
          </ol>
          <p><strong>Important:</strong> Passing the automated checker is not a certification of WCAG or PDF/UA conformance. After hand-fixing tags in Acrobat, replace the website PDF with that corrected file; do not auto-tag the corrected file again because auto-tagging can rebuild its tag structure.</p>
        </section>

        <div className="admin-accessibility-sections">{report.sections.map((section) => <section key={section.category}><h4>{section.category}</h4><ul>{section.rules.map((rule, index) => { const statusClass = accessibilityRuleStatusClass(rule.status); const statusLabel = isAutomaticallyRepairedCheck(rule.name) ? statusClass === 'passed' ? 'Fixed · passed' : statusClass === 'failed' ? 'Still failed' : rule.status : rule.status; return <li key={`${rule.name}-${index}`}><span className={`accessibility-rule-status ${statusClass}`}>{statusLabel}</span><div><strong>{rule.name}</strong>{rule.description && <p>{rule.description}</p>}<AccessibilityRuleHelp category={section.category} rule={rule} /></div></li> })}</ul></section>)}</div>
      </div>
    </details>
  )
}

const quickLinks = [
  { icon: 'notice', title: 'Public Notices', description: 'Official notices, announcements, hearings, and important information.', href: '/public-notices' },
  { icon: 'meeting', title: 'Meetings & Agendas', description: 'Upcoming meetings, agendas, minutes, and public body information.', href: '/meeting-minutes' },
  { icon: 'calendar', title: 'County Calendar', description: 'Government meetings, community events, deadlines, and important dates.', href: '/calendar' },
  { icon: 'briefcase', title: 'Bid Notices', description: 'Current bids, requests for proposals, and procurement opportunities.', href: '/bid-notices' },
]

const services = [
  { icon: 'people', title: 'Animal Control', text: 'Animal control services, office information, adoption guidance, and reporting contacts.', href: '/animal-control' },
  { icon: 'inspection', title: 'Building Safety / Inspection', text: 'Permits, inspections, building requirements, and development information.', href: '/building-inspections' },
  { icon: 'budget', title: 'Central Accounting', text: 'County accounting, accounts payable, budget, payroll, personnel, and benefits information.', href: '/central-accounting' },
  { icon: 'briefcase', title: 'Central Purchasing', text: 'County purchasing, vendor registration, purchase orders, and procurement forms.', href: '/central-purchasing' },
  { icon: 'building', title: 'County Administration', text: 'County government operations, administration, and public services.', href: '/county-administration' },
  { icon: 'shield', title: 'E-911', text: 'Emergency communications, public safety dispatch, resources, and contact information.', href: 'https://www.leecounty911.com/' },
  { icon: 'briefcase', title: 'Economic Development Authority', text: 'Business development, workforce, available sites, incentives, and investment resources.', href: 'https://leecountyeda.com/' },
  { icon: 'form', title: 'Electoral Board / Registrar', text: 'Voter registration, elections, absentee voting, polling places, and election information.', href: 'https://www.leecova.com/electrical-board-registrar' },
  { icon: 'recycle', title: 'Litter Control / Recycling', text: 'Waste disposal, litter prevention, cleanup programs, and recycling updates.', href: '/litter-control-recycling' },
  { icon: 'departments', title: 'Public Works', text: 'Solid waste, the transfer station, convenience centers, fees, and operating information.', href: 'https://www.leecova.com/public-works' },
  { icon: 'map', title: 'Tourism', text: 'Attractions, events, outdoor recreation, lodging, dining, and visitor information.', href: 'https://www.ilovelee.org/' },
  { icon: 'employment', title: 'Works Program', text: 'Lee County Works Program information, services, and contact details.', href: 'https://www.leecova.com/works-program' },
  { icon: 'zoning', title: 'Zoning Department', text: 'Zoning information, applications, regulations, and planning resources.', href: '/zoning-department' },
]

const countyServiceCategories = [
  { value: 'county', label: 'County departments' },
  { value: 'constitutional', label: 'Constitutional offices' },
  { value: 'safety', label: 'Public safety' },
  { value: 'community', label: 'Community services' },
  { value: 'courts', label: 'Courts & legal' },
]

const countyServiceDirectory = [
  { icon: 'people', title: 'Animal Control', phone: '276-346-7710', category: 'county', href: '/animal-control' },
  { icon: 'inspection', title: 'Building Safety / Inspection', phone: '276-346-7715', category: 'county', href: '/building-inspections' },
  { icon: 'budget', title: 'Central Accounting', phone: '276-346-7714', category: 'county', href: '/central-accounting' },
  { icon: 'briefcase', title: 'Central Purchasing', phone: '276-346-7714', category: 'county', href: '/central-purchasing' },
  { icon: 'building', title: 'County Administration', phone: '276-346-7714', category: 'county', href: '/county-administration' },
  { icon: 'shield', title: 'E-911', phone: '276-346-6653', category: 'safety', href: 'https://www.leecounty911.com/' },
  { icon: 'briefcase', title: 'Economic Development Authority', phone: '276-346-7766', category: 'community', href: 'https://leecountyeda.com/' },
  { icon: 'form', title: 'Electoral Board / Registrar', phone: '276-346-7780', category: 'county', href: 'https://www.leecova.com/electrical-board-registrar' },
  { icon: 'recycle', title: 'Litter Control / Recycling', phone: '276-346-7710', category: 'county', href: '/litter-control-recycling' },
  { icon: 'departments', title: 'Public Works', phone: '276-346-7788', category: 'county', href: 'https://www.leecova.com/public-works' },
  { icon: 'map', title: 'Tourism', phone: '276-548-8871', category: 'community', href: 'https://www.ilovelee.org/' },
  { icon: 'employment', title: 'Works Program', phone: '276-346-4364', category: 'county', href: 'https://www.leecova.com/works-program' },
  { icon: 'zoning', title: 'Zoning Department', phone: '276-346-7715', category: 'county', href: '/zoning-department' },
  { icon: 'payment', title: 'Treasurer', phone: '276-346-7716', category: 'constitutional', href: 'https://www.leecountytreasurer.com/' },
  { icon: 'budget', title: 'Commissioner of Revenue', phone: '276-346-7722', category: 'constitutional', href: 'https://www.leecor.org/' },
  { icon: 'form', title: 'Circuit Court Clerk', phone: '276-346-7763', category: 'constitutional', href: 'https://www.leeccc.com/' },
  { icon: 'shield', title: 'Sheriff', phone: '276-346-7753', category: 'constitutional', href: 'https://www.leecountysheriff.net/' },
  { icon: 'scales', title: "Commonwealth's Attorney", phone: '276-346-1921', category: 'constitutional', href: 'https://www.leecwa.com/' },
  { icon: 'people', title: 'Lee County DSS', phone: '276-346-1010', category: 'community', href: 'https://www.leecountydss.com/' },
  { icon: 'columns', title: 'General District Court Clerk', phone: '276-346-7729', category: 'courts' },
  { icon: 'columns', title: 'Juvenile & Domestic Relations Court Clerk', phone: '276-346-7735', category: 'courts' },
  { icon: 'people', title: 'Victim/Witness Advocate', phone: '276-346-2689', category: 'courts', href: '/victim-witness-program' },
]

const governmentLinks = [
  { icon: 'people', title: 'Board of Supervisors', text: 'Meet the elected representatives serving Lee County’s five districts.', href: '/board-of-supervisors' },
  { icon: 'building', title: 'County Administration', text: 'Connect with the County Administrator and county operations.', href: '/county-administration' },
  { icon: 'columns', title: 'Constitutional Offices', text: "Lee County's constitutional officers and their services.", href: '/elected-officials' },
  { icon: 'scales', title: 'Courts', text: 'Information and resources for court services serving Lee County.', href: '/courts' },
]

const countyAdministrationResponsibilities = [
  { icon: 'building', title: 'County operations', text: 'Direct the day-to-day work of county government and coordinate the delivery of public services.' },
  { icon: 'people', title: 'Staff leadership', text: 'Supervise county staff and support departments in carrying out their responsibilities to the community.' },
  { icon: 'form', title: 'Board policy', text: 'Implement policies and priorities established by the Board of Supervisors and serve as Clerk to the Board.' },
  { icon: 'link', title: 'Agency coordination', text: 'Work with local, regional, and state partners to connect Lee County residents with effective services.' },
]

const countyAdministrationResources = [
  { icon: 'people', title: 'Board of Supervisors', text: 'County leadership, district representatives, and Board information.', href: '/board-of-supervisors' },
  { icon: 'meeting', title: 'Meetings & agendas', text: 'Browse agendas, minutes, and available audio recordings.', href: '/meeting-minutes' },
  { icon: 'notice', title: 'Public notices', text: 'Read current official notices and opportunities for public input.', href: '/public-notices' },
  { icon: 'budget', title: 'County budgets', text: 'Access published county budgets and financial documents.', href: '/county-budgets' },
  { icon: 'form', title: 'County documents', text: 'Search forms, reports, policies, and public records.', href: '/documents' },
  { icon: 'map', title: 'Mapping & GIS', text: 'Open Lee County mapping and geographic information resources.', href: 'https://www.leecova.com/mapping-gis', external: true },
  { icon: 'code', title: 'Lee County Code', text: 'Review county ordinances in the online code library.', href: 'https://codelibrary.amlegal.com/codes/leecountyva/latest/overview', external: true },
  { icon: 'employment', title: 'Employment', text: 'Find county departments and employment information.', href: '/departments' },
]

const fallbackBoardSupervisors = [
  { district: 1, name: 'Mike Kidwell', address_line_1: '903 Trojan Dr.', address_line_2: 'Ewing, VA 24248', phone: '', image_url: SUPERVISOR_FALLBACK_IMAGE_URL, image_alt: 'Lee County, Virginia seal' },
  { district: 2, name: 'Roger Waddell', address_line_1: 'P.O. Box 333', address_line_2: 'Jonesville, VA 24263', phone: '423-335-1987', image_url: SUPERVISOR_FALLBACK_IMAGE_URL, image_alt: 'Lee County, Virginia seal' },
  { district: 3, name: 'Brian Shoemaker', address_line_1: '777 Hickory Flats Rd.', address_line_2: 'Pennington Gap, VA 24277', phone: '', image_url: SUPERVISOR_FALLBACK_IMAGE_URL, image_alt: 'Lee County, Virginia seal' },
  { district: 4, name: 'Josh Flanary', address_line_1: 'P.O. Box 703', address_line_2: 'Dryden, VA 24243', phone: '', image_url: SUPERVISOR_FALLBACK_IMAGE_URL, image_alt: 'Lee County, Virginia seal' },
  { district: 5, name: 'D.D. Leonard', address_line_1: '120 Bear Road', address_line_2: 'Keokee, VA 24265', phone: '', image_url: SUPERVISOR_FALLBACK_IMAGE_URL, image_alt: 'Lee County, Virginia seal' },
]

const fallbackSiteRoles = [
  { role_key: 'county_administrator', department: 'County Administration', role_title: 'County Administrator', person_name: 'Clint Carter', email: 'ccarter@leecova.org', secondary_email: '', phone: '(276) 346-7714', display_order: 10 },
  { role_key: 'administrative_assistant', department: 'County Administration', role_title: 'Administrative Assistant', person_name: 'Angie Thomas', email: 'athomas@leecova.org', secondary_email: '', phone: '(276) 346-7714', display_order: 20 },
  { role_key: 'building_code_official', department: 'Building Safety / Inspection', role_title: 'Building Code Official', person_name: 'Joshua Cox', email: 'jcox@leecova.org', secondary_email: '', phone: '(276) 346-7715', display_order: 30 },
  { role_key: 'planning_zoning_secretary', department: 'Building and Zoning', role_title: 'Secretary', person_name: 'Cathy Wilder', email: 'cpwilder@leecova.org', secondary_email: '', phone: '(276) 346-7715', display_order: 40 },
  { role_key: 'litter_control_coordinator', department: 'Litter Control and Recycling', role_title: 'Litter Control Coordinator', person_name: '', email: 'leelc@leecova.org', secondary_email: 'lcac@leecova.org', phone: '(276) 346-7710', display_order: 50 },
  { role_key: 'victim_witness_director', department: 'Victim/Witness Assistance Program', role_title: 'Director, Victim/Witness Assistance Program', person_name: 'Billie Kay Coleman', email: 'bcoleman@leecova.org', secondary_email: '', phone: '(276) 346-2689', display_order: 60 },
  { role_key: 'animal_control_chief_deputy', department: 'Animal Control', role_title: 'Chief Deputy Animal Control Officer', person_name: 'Allen Fortner', email: 'lcac@leecova.org', secondary_email: '', phone: '(276) 346-7710', display_order: 70 },
  { role_key: 'animal_control_deputy', department: 'Animal Control', role_title: 'Deputy Animal Control Officer', person_name: 'Cecil Miles', email: '', secondary_email: '', phone: '(276) 346-7710', display_order: 80 },
  { role_key: 'central_accounting_clerk', department: 'Central Accounting', role_title: 'Accounting Clerk', person_name: 'Jeny Hughes', email: 'jhughes@leecova.org', secondary_email: '', phone: '(276) 346-7714', display_order: 90 },
  { role_key: 'central_purchasing_clerk', department: 'Central Purchasing', role_title: 'Purchasing Clerk', person_name: 'Jerrica Eldridge-Carter', email: 'jeldridge-carter@leecova.org', secondary_email: '', phone: '(276) 346-7714', display_order: 100 },
]

function mergeSiteRoles(records = []) {
  const savedRoles = new Map(records.map((role) => [role.role_key, role]))
  const mergedFallbacks = fallbackSiteRoles.map((fallback) => ({ ...fallback, ...(savedRoles.get(fallback.role_key) || {}) }))
  const knownKeys = new Set(fallbackSiteRoles.map((role) => role.role_key))
  return [...mergedFallbacks, ...records.filter((role) => !knownKeys.has(role.role_key))]
    .sort((first, second) => (first.display_order || 0) - (second.display_order || 0))
}

function getSiteRole(roles, roleKey) {
  return roles.find((role) => role.role_key === roleKey)
    || fallbackSiteRoles.find((role) => role.role_key === roleKey)
    || { role_key: roleKey, department: '', role_title: '', person_name: '', email: '', secondary_email: '', phone: '' }
}

function roleInitials(role) {
  const source = role.person_name || role.role_title || ''
  const parts = source.replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/).filter(Boolean)
  return parts.slice(0, 2).map((part) => part[0]).join('').toUpperCase() || 'LC'
}

function phoneHref(phone) {
  const digits = String(phone || '').replace(/\D/g, '')
  return digits ? `tel:${digits}` : ''
}

function useSiteRoles() {
  const [roles, setRoles] = useState(fallbackSiteRoles)

  useEffect(() => {
    let active = true
    if (!supabase) return undefined

    supabase
      .from('site_roles')
      .select('role_key,department,role_title,person_name,email,secondary_email,phone,display_order')
      .order('display_order', { ascending: true })
      .then(({ data, error }) => {
        if (active && !error && data?.length) setRoles(mergeSiteRoles(data))
      })

    return () => { active = false }
  }, [])

  return roles
}

const BUILDING_PERMIT_PORTAL_URL = 'https://leecountyvapermit.portal.iworq.net/portalhome/leecountyvapermit'
const ZONING_PERMIT_PORTAL_URL = 'https://leecountyvapz.portal.iworq.net/portalhome/leecountyvapz'

const fallbackZoningDocuments = [
  {
    document_key: 'zoning-ordinance',
    title: 'Lee County Zoning Ordinance',
    description: 'Review the county ordinance governing zoning districts, land uses, and development standards.',
    external_url: 'https://www.leecova.com/_files/ugd/174d8e_2f7c6228017c4dc08bad880c65e0e986.pdf',
    display_order: 10,
    is_published: true,
  },
  {
    document_key: 'comprehensive-plan',
    title: '2025 Updated Comprehensive Plan',
    description: 'Read Lee County’s long-range guide for land use, growth, public facilities, and community development.',
    external_url: 'https://www.leecova.com/_files/ugd/0394e7_de4fe8a4731a4b21958fb9430a6956d2.pdf',
    display_order: 20,
    is_published: true,
  },
  {
    document_key: 'zoning-permit-application',
    title: 'Zoning Permit Application',
    description: 'Application for a zoning permit for a dwelling, manufactured home, replacement home, or other project.',
    external_url: 'https://www.leecova.com/_files/ugd/174d8e_5f3a31c8ea3240588d27959927cbf588.pdf',
    display_order: 30,
    is_published: true,
  },
  {
    document_key: 'variance-application',
    title: 'Variance Application',
    description: 'Application for consideration by the Lee County Board of Zoning Appeals.',
    external_url: 'https://www.leecova.com/_files/ugd/174d8e_6852920433674bcd8cfbd2b4c94b9a1b.pdf',
    display_order: 40,
    is_published: true,
  },
  {
    document_key: 'rezoning-application',
    title: 'Rezoning Application',
    description: 'Application to request an amendment to the zoning map or a change to a property’s zoning classification.',
    external_url: 'https://www.leecova.com/_files/ugd/174d8e_09c5f3482c8943679b18b2ef2fbb07a6.pdf',
    display_order: 50,
    is_published: true,
  },
  {
    document_key: 'special-use-application',
    title: 'Special Use Permit Application',
    description: 'Application for a use that requires review by the Planning Commission and Board of Supervisors.',
    external_url: 'https://www.leecova.com/_files/ugd/174d8e_b4891acf3a724f7f8a9c0688f8b98af6.pdf',
    display_order: 60,
    is_published: true,
  },
]

const employeeFormGroups = [
  { id: 'enrollment-forms', key: 'enrollment', eyebrow: 'Enrollment', title: 'Enrollment forms', description: 'Insurance and emergency air-medical enrollment documents.' },
  { id: 'tax-forms', key: 'tax', eyebrow: 'Taxes', title: 'Tax withholding forms', description: 'Federal and Virginia employee tax-withholding documents.' },
  { id: 'payroll-forms', key: 'payroll', eyebrow: 'Payroll', title: 'Payroll forms', description: 'Direct deposit, sick leave sharing, and insurance-account changes.' },
]

const fallbackEmployeeFormDocuments = [
  { document_key: 'insurance-enrollment', group_key: 'enrollment', title: 'Insurance Enrollment Form', description: '', external_url: 'https://www.leecova.com/_files/ugd/174d8e_5e4bd52d5ebc48eaab90da16d1ea27de.pdf', display_order: 10, is_published: true },
  { document_key: 'airmed-application', group_key: 'enrollment', title: 'AirMed Application', description: '', external_url: 'https://www.leecova.com/_files/ugd/174d8e_859745a4b71c413db505aa40de65aef7.pdf', display_order: 20, is_published: true },
  { document_key: 'federal-tax-withholding', group_key: 'tax', title: 'Federal Tax Withholding Form', description: '', external_url: 'https://www.leecova.com/_files/ugd/174d8e_8e2e0b0fa6e34825ab20a60b8526cfae.pdf', display_order: 30, is_published: true },
  { document_key: 'virginia-tax-withholding', group_key: 'tax', title: 'Virginia Tax Withholding Form', description: '', external_url: 'https://www.leecova.com/_files/ugd/174d8e_ec3d83e768f64db78ae7be619fef7324.pdf', display_order: 40, is_published: true },
  { document_key: 'direct-deposit-request', group_key: 'payroll', title: 'Direct Deposit Request Form', description: '', external_url: 'https://www.leecova.com/_files/ugd/174d8e_27a0190c19ad428a8448ef07fa8aba43.pdf', display_order: 50, is_published: true },
  { document_key: 'sick-leave-sharing-application', group_key: 'payroll', title: 'Sick Leave Sharing Application', description: '', external_url: 'https://www.leecova.com/_files/ugd/174d8e_2f0b6ed05b3148b5a898b32e13360788.pdf', display_order: 60, is_published: true },
  { document_key: 'sick-leave-sharing-donation', group_key: 'payroll', title: 'Sick Leave Sharing Donation', description: '', external_url: 'https://www.leecova.com/_files/ugd/174d8e_608c49415792440e888ed9dd953ea1df.pdf', display_order: 70, is_published: true },
  { document_key: 'bcbs-name-address-change', group_key: 'payroll', title: 'BC/BS Name / Address Change', description: '', external_url: 'https://www.leecova.com/_files/ugd/174d8e_8bfbd2e3c86447529c8493141a90afff.pdf', display_order: 80, is_published: true },
  { document_key: 'vrs-beneficiary-designation', group_key: 'vrs', title: 'Beneficiary Designation', description: '', external_url: 'https://www.leecova.com/_files/ugd/174d8e_c7f149945df94edd816bf431bb5dabb8.pdf', display_order: 90, is_published: true },
  { document_key: 'purchasing-bidders-list', group_key: 'purchasing', title: 'Bidder’s List Form', description: 'Register to receive information about county purchasing opportunities.', external_url: 'https://www.leecova.com/_files/ugd/174d8e_1d3bf97954d04f6bb9594941587d4541.pdf', display_order: 100, is_published: true },
  { document_key: 'purchasing-w9', group_key: 'purchasing', title: 'W-9', description: 'Provide taxpayer identification information to the Purchasing Department.', external_url: 'https://www.leecova.com/_files/ugd/174d8e_ef896f8b856249dc99f855d3a21262e9.pdf', display_order: 110, is_published: true },
]

function departmentDocumentGroupTitle(groupKey) {
  if (groupKey === 'vrs') return 'VRS resources'
  if (groupKey === 'purchasing') return 'Purchasing vendor forms'
  return employeeFormGroups.find((group) => group.key === groupKey)?.title || 'Department forms'
}

const zoningPermitRequirements = [
  'Manufactured homes',
  'Construction of residential, commercial, or public buildings',
  'Additions to existing buildings',
  'Alterations to structural components',
  'Installation, removal, or closure of underground or above-ground storage tanks',
]

const manufacturedHomeSteps = [
  'Obtain septic approval from the Lee County Health Department.',
  'Determine how the property is currently zoned. Call the Zoning Department if you need help.',
  'If the property is zoned A-1 or R-2, bring the manufactured home invoice or description and a copy of your deed to the office for a zoning permit. Then continue to Step 6.',
  'For any other zoning classification, apply for a variance and appear before the Board of Zoning Appeals.',
  'If the Board of Zoning Appeals approves the variance, bring the manufactured home invoice or description and a copy of your deed to the office for a zoning permit.',
  'Obtain a building permit from the Building Inspector. You may obtain it at the same time as the zoning permit.',
  'Arrange the required construction-stage inspections with the Building Inspector.',
  'After all inspections are complete, obtain a Certificate of Occupancy from the Building Inspector.',
  'Once the Certificate of Occupancy has been issued, the home may be occupied.',
]

const zoningApplicationRequirements = [
  {
    title: 'Zoning permit',
    documentKey: 'zoning-permit-application',
    items: ['Completed application form', 'Copy of the recorded deed'],
    fee: '$20',
  },
  {
    title: 'Variance request',
    documentKey: 'variance-application',
    items: ['Completed application form', 'Copy of the recorded deed', 'List of adjacent property owners'],
    fee: 'Residential $100 · Commercial $150',
  },
  {
    title: 'Rezoning request',
    documentKey: 'rezoning-application',
    items: ['Completed application form', 'Copy of the recorded deed', 'Plat and sketch of the property'],
    fee: '$150',
  },
  {
    title: 'Special use permit',
    documentKey: 'special-use-application',
    items: ['Completed application form', 'Copy of the recorded deed', 'Copy of VDOT commercial entrance approval, when applicable'],
    fee: 'Residential $100 · Commercial $150',
  },
  {
    title: 'Zoning text amendment',
    documentKey: 'rezoning-application',
    items: ['Completed application form', 'Copy of the recorded deed', 'Plat and sketch of the property, when applicable'],
    fee: '$150',
  },
]

const zoningFees = [
  { label: 'Zoning permit', fee: '$20' },
  { label: 'Special use permit', fee: 'Residential $100 / Commercial $150' },
  { label: 'Rezoning request', fee: '$150' },
  { label: 'Zoning text amendment', fee: '$150' },
  { label: 'Variance request', fee: 'Residential $100 / Commercial $150' },
  { label: 'Printed zoning manual', fee: '$25' },
]

const buildingPermitRequirements = [
  'Removal or disturbance of asbestos-containing material',
  'Repair or replacement of a required component in a fire- or smoke-rated assembly',
  'Electrical wiring',
  'Fire protection, mechanical, or fuel supply systems',
  'Installation, removal, or closure of underground or above-ground storage tanks',
  'Manufactured home installation',
  'Construction of residential, commercial, or public buildings',
  'Demolition of a building or structure',
  'Additions to existing buildings',
  'Alterations to structural components',
]

const buildingFeeColumns = [
  [
    {
      title: 'Manufactured homes',
      items: [
        { label: 'Single-wide manufactured home', fee: '$75' },
        { label: 'Double-wide manufactured home', fee: '$150' },
      ],
    },
    {
      title: 'Residential',
      items: [
        { label: 'Building fee', note: 'Includes garages, carports, and decks', fee: '$0.10 per sq. ft. ($35 minimum)' },
        { label: 'Unfinished basements / storage buildings', fee: '$0.03 per sq. ft. ($35 minimum)' },
        { label: 'Electrical fee', fee: '$50' },
        { label: 'Plumbing fee', fee: '$50' },
        { label: 'Mechanical fee', note: 'Includes HVAC, gas logs, and heaters', fee: '$50' },
        { label: 'Certificate of occupancy', fee: '$15' },
        { label: 'Change of occupancy', fee: '$25' },
        { label: 'Sprinkler fee', fee: '$0.05 per sq. ft.' },
        { label: 'Generators', fee: '$60' },
        { label: 'Moved building', fee: '$30' },
        { label: 'Reinspection fee', fee: '$50' },
      ],
    },
    {
      title: 'Site and structure permits',
      items: [
        { label: 'Structure fee', note: 'Tanks, towers, utilities, and similar structures', fee: '$5 per $1,000 ($50 minimum)' },
        { label: 'Land-disturbing permit', fee: '$30 plus a $1,000-per-acre bond' },
        { label: 'Floodplain development permit', fee: '$2 per acre ($50 minimum, $100 maximum)' },
      ],
    },
  ],
  [
    {
      title: 'Commercial buildings',
      items: [
        { label: 'Building fee', fee: '$0.15 per sq. ft. ($50 minimum)' },
        { label: 'Plumbing fee', fee: '$50' },
        { label: 'Mechanical fee', fee: '$0.008 per sq. ft. ($45 minimum)' },
        { label: 'Commercial kitchen hoods', fee: '$80' },
        { label: 'Certificate of occupancy', fee: '$35' },
        { label: 'Change of occupancy', fee: '$35' },
        { label: 'Sprinkler fee', fee: '$0.05 per sq. ft.' },
        { label: 'Generators / solar PV systems', fee: '$70' },
      ],
    },
    {
      title: 'Electrical service',
      items: [
        { label: '100 amp, single-phase', fee: '$25' },
        { label: '100 amp, three-phase', fee: '$30' },
        { label: '200 amp, single-phase', fee: '$50' },
        { label: '200 amp, three-phase', fee: '$75' },
        { label: '400–600 amp, any phase', fee: '$125' },
        { label: 'Above 600 amp', fee: '$200' },
      ],
    },
    {
      title: 'Swimming pools',
      items: [
        { label: 'Private pool', fee: '$50' },
        { label: 'Public pool', fee: '$100' },
      ],
    },
    {
      title: 'Demolition permits',
      items: [
        { label: 'Residential', fee: '$50' },
        { label: 'Commercial', fee: '$100' },
      ],
    },
    {
      title: 'Signs',
      items: [
        { label: 'Up to 100 sq. ft.', fee: '$25' },
        { label: '100–200 sq. ft.', fee: '$50' },
        { label: 'Above 200 sq. ft.', fee: '$100' },
      ],
    },
  ],
]

const solarPermitChecklist = [
  {
    title: 'Confirm the permit type',
    text: 'Residential, grid-tied photovoltaic systems using roof-, ground-, or pole-mounted arrays are covered by an electrical permit. Solar thermal and commercial photovoltaic systems require a separate permit.',
  },
  {
    title: 'Complete utility approvals',
    text: 'The owner or owner’s agent must complete all required applications and contracts and obtain required approval from the local electric utility before applying for an electrical permit.',
  },
  {
    title: 'Verify an existing roof',
    text: 'For a system installed on an existing roof, a structural engineer or architect must confirm that the roof can support the added weight. A certification letter is required before a permit can be issued.',
  },
  {
    title: 'Submit system documentation',
    text: 'The photovoltaic system must be a complete packaged system with matching components or an engineered system. Submit an electrical drawing and component literature for approval.',
  },
]

const businessLinks = [
  'Business & Economic Development',
  'Planning, Zoning & Development',
  'County Bids & Procurement',
  'Property & GIS Information',
  'Employment Opportunities',
]

const resourceLinks = [
  { icon: 'resources', title: 'Resources', text: 'Helpful county and community resources.' },
  { icon: 'link', title: 'County Links', text: 'Local, regional, state, and community organizations.' },
  { icon: 'employment', title: 'Employment', text: 'Employment opportunities with Lee County.' },
  { icon: 'form', title: 'Employee Forms', text: 'Forms and resources for county employees.', href: '/employee-forms' },
  { icon: 'payment', title: 'Payments', text: 'Online payment resources for county services.' },
]

const publicInfoLinks = [
  { icon: 'property', title: 'Property Cards', text: 'View available property card information.' },
  { icon: 'map', title: 'Mapping & GIS', text: 'Explore county maps and geographic information.' },
  { icon: 'budget', title: 'County Budget', text: 'Review county budgets and financial documents.', href: '/county-budgets' },
  { icon: 'audit', title: 'County Audits', text: 'Access audit reports and financial information.' },
  { icon: 'disbursement', title: 'Disbursements', text: 'View county financial disbursement information.' },
  { icon: 'code', title: 'Lee County Code', text: 'Access local ordinances and the Code of Lee County.' },
]

const updates = [
  { label: 'Public notice', date: 'County information', title: 'Official announcements, notices, and public information', icon: 'notice', href: '/public-notices' },
  { label: 'County meetings', date: 'Agendas & minutes', title: 'Find upcoming meetings and public meeting records', icon: 'meeting', href: '/meeting-minutes' },
  { label: 'Events calendar', date: 'Dates & deadlines', title: 'See community events and important county dates', icon: 'calendar', href: '/calendar' },
]

const publicNoticeResources = [
  {
    icon: 'code',
    title: 'County Ordinances',
    text: 'Search and review the current Code of Lee County, Virginia.',
    href: 'https://codelibrary.amlegal.com/codes/leecountyva/latest/overview',
    label: 'View county code',
  },
  {
    icon: 'map',
    title: '2025 Comprehensive Plan',
    text: 'Read Lee County’s long-range guide for growth, land use, and community development.',
    href: 'https://www.leecova.com/_files/ugd/0394e7_de4fe8a4731a4b21958fb9430a6956d2.pdf?dn=Lee-County-2025-Comprehensive-Plan.pdf',
    download: 'Lee-County-2025-Comprehensive-Plan.pdf',
    label: 'Download plan (PDF)',
  },
]

const fallbackPublicNotices = [
  {
    id: 'website-rfp',
    slug: 'website-redesign-and-development',
    icon: 'briefcase',
    notice_type: 'Request for proposals',
    posted_at: '2026-09-21',
    title: 'Website Redesign and Development',
    summary: 'The County of Lee, Virginia is soliciting proposals from qualified firms or individuals to provide website redesign and development services.',
    body: 'Firms or individuals submitting proposals must meet the minimum qualifications and criteria described in the full request. Selection will be based on the proposal that best meets the needs of the county. Price will be considered, but will not be the sole determining factor.',
    deadline_at: '2026-10-15T14:00:00',
    contact_name: 'Jerrica Eldridge-Carter, Purchasing Clerk',
    contact_phone: '(276) 346-7714',
    action_url: 'https://www.leecova.com/_files/ugd/0394e7_3ccd9a52796544be9420115969ace47c.pdf',
    action_label: 'View full RFP (PDF)',
    is_featured: true,
    status: 'published',
  },
  {
    id: 'roadway-safety-survey',
    slug: 'virginia-2026-roadway-safety-survey',
    icon: 'road',
    notice_type: 'Public input requested',
    title: 'Virginia 2026 Roadway Safety Survey',
    summary: 'The Virginia Department of Transportation and the Virginia Strategic Highway Safety Plan Steering Committee are seeking public input to help update Virginia’s 2027–2031 Strategic Highway Safety Plan.',
    body: 'Residents are encouraged to complete and share the survey so the plan reflects a broad and diverse group of Virginians.',
    action_url: 'https://publicinput.com/i31756',
    action_label: 'Take the survey',
    created_at: '2026-09-23T00:00:00',
    status: 'published',
  },
  {
    id: 'well-services',
    slug: 'well-repair-and-maintenance',
    icon: 'water',
    notice_type: 'As-needed services',
    title: 'Well Repair and Maintenance',
    summary: 'Lee County is seeking as-needed services for residential wells located near the Lee County Transfer Station in Jonesville, Virginia.',
    body: 'Services may include pump repair or replacement and other well maintenance. Qualified and interested entities may submit a statement to the Lee County Administrator’s Office, Room 111, Lee County Courthouse, P.O. Box 367, Jonesville, VA 24263.',
    contact_name: 'Clint Carter, County Administrator',
    contact_phone: '(276) 346-7714',
    created_at: '2026-09-23T00:00:00',
    status: 'published',
  },
  {
    id: 'second-amendment-statement',
    slug: 'second-amendment-commitment',
    icon: 'shield',
    notice_type: 'Board statement',
    title: 'Commitment to the Second Amendment',
    summary: 'The Lee County Board of Supervisors affirms its strong commitment to the Second Amendment and to the citizens of Lee County.',
    body: '',
    created_at: '2026-09-23T00:00:00',
    status: 'published',
  },
]

const noticeTypes = [
  'Public notice',
  'Request for proposals',
  'Public input requested',
  'As-needed services',
  'Public hearing',
  'Board statement',
]

const meetingTypes = [
  'Regular Meeting',
  'Recessed Meeting',
  'Special Called Meeting',
  'Annual Meeting',
  'Organizational Meeting',
  'Public Hearing',
  'Work Session',
  'Other',
]

const EVENT_CATEGORIES = [
  'Community',
  'Festival',
  'Live Music',
  'Arts & Culture',
  'Outdoors',
  'Family',
  'Government',
  'Other',
]

const EVENT_CSV_COLUMNS = ['title', 'category', 'start_date', 'start_time', 'end_date', 'end_time', 'all_day', 'venue', 'address', 'website', 'description']
const EVENT_CSV_MAX_EVENTS = 100
const EVENT_CSV_MAX_BYTES = 2 * 1024 * 1024
const EVENT_CSV_HEADERS = {
  title: 'title',
  event_title: 'title',
  category: 'category',
  start_date: 'startDate',
  start_time: 'startTime',
  end_date: 'endDate',
  end_time: 'endTime',
  all_day: 'allDay',
  allday: 'allDay',
  venue: 'locationName',
  location: 'locationName',
  location_name: 'locationName',
  address: 'address',
  street_address: 'address',
  website: 'websiteUrl',
  website_url: 'websiteUrl',
  url: 'websiteUrl',
  description: 'description',
}

const meetingYears = Array.from({ length: PUBLIC_RECORD_RETENTION_YEARS + 1 }, (_, index) => new Date().getFullYear() - index)

const meetingArchiveBaseUrl = import.meta.env.VITE_MEETING_ARCHIVE_BASE_URL?.trim().replace(/\/$/, '') || ''

function encodeArchivePath(value) {
  return value.split('/').map((segment) => encodeURIComponent(segment)).join('/')
}

function historicalMeetingUrl(document) {
  if (!document.archive_path) return document.external_url || ''
  const archivePath = encodeArchivePath(document.archive_path)
  if (meetingArchiveBaseUrl) return `${meetingArchiveBaseUrl}/${archivePath}`
  return document.external_url || ''
}

function meetingDocumentIdentity(document) {
  const type = document.meeting_type?.toLowerCase().replace(/\s+part\s+\d+$/i, '').replace(/secondary system six-year plan|ssyp/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
  return `${document.meeting_date}|${type}|${document.document_type}|${document.part || ''}`
}

function parseCsvRows(text) {
  const rows = []
  let row = []
  let field = ''
  let quoted = false

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        field += '"'
        index += 1
      } else if (character === '"') quoted = false
      else field += character
    } else if (character === '"' && field.length === 0) quoted = true
    else if (character === ',') {
      row.push(field)
      field = ''
    } else if (character === '\n' || character === '\r') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      if (character === '\r' && text[index + 1] === '\n') index += 1
    } else field += character
  }

  if (quoted) throw new Error('The CSV has an unclosed quoted field.')
  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

function normalizeCsvHeader(value) {
  return value.replace(/^\ufeff/, '').trim().toLowerCase().replace(/[\s-]+/g, '_')
}

function parseEventDate(value, label, required = false) {
  const input = value.trim()
  if (!input) {
    if (required) throw new Error(`${label} is required.`)
    return ''
  }

  const isoMatch = input.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  const usMatch = input.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  let year
  let month
  let day
  if (isoMatch) [, year, month, day] = isoMatch.map(Number)
  else if (usMatch) [, month, day, year] = usMatch.map(Number)
  else throw new Error(`${label} must use YYYY-MM-DD or M/D/YYYY.`)

  const parsed = new Date(Date.UTC(year, month - 1, day))
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) {
    throw new Error(`${label} is not a valid date.`)
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function parseEventTime(value, label, required = false) {
  const input = value.trim()
  if (!input) {
    if (required) throw new Error(`${label} is required unless the event is all day.`)
    return ''
  }

  const match = input.match(/^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(a\.?m\.?|p\.?m\.?)?$/i)
  if (!match) throw new Error(`${label} must use a time such as 18:30 or 6:30 PM.`)
  let hour = Number(match[1])
  const minute = Number(match[2] ?? 0)
  const meridiem = match[3]?.toLowerCase().replaceAll('.', '')
  if (minute > 59) throw new Error(`${label} is not a valid time.`)
  if (meridiem) {
    if (hour < 1 || hour > 12) throw new Error(`${label} is not a valid time.`)
    if (hour === 12) hour = 0
    if (meridiem === 'pm') hour += 12
  } else if (hour > 23) throw new Error(`${label} is not a valid time.`)
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

function parseAllDay(value) {
  const normalized = value.trim().toLowerCase()
  if (!normalized || ['no', 'false', '0', 'n'].includes(normalized)) return false
  if (['yes', 'true', '1', 'y'].includes(normalized)) return true
  throw new Error('All day must be Yes or No.')
}

function normalizeEventCategory(value) {
  if (!value.trim()) return 'Community'
  const normalized = value.trim().toLowerCase().replaceAll('&', 'and').replace(/\s+/g, ' ')
  const category = EVENT_CATEGORIES.find((item) => item.toLowerCase().replaceAll('&', 'and') === normalized)
  if (!category) throw new Error(`Category must be one of: ${EVENT_CATEGORIES.join(', ')}.`)
  return category
}

function easternDateTimeToIso(date, time = '00:00') {
  const initial = new Date(`${date}T${time}:00.000Z`)
  const getOffset = (value) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(value)
    const values = Object.fromEntries(parts.map(({ type, value: partValue }) => [type, partValue]))
    return Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day), Number(values.hour), Number(values.minute), Number(values.second)) - value.getTime()
  }
  let result = new Date(initial.getTime() - getOffset(initial))
  result = new Date(initial.getTime() - getOffset(result))
  return result.toISOString()
}

function normalizeEventWebsite(value) {
  const input = value.trim()
  if (!input) return null
  const candidate = /^https?:\/\//i.test(input) ? input : `https://${input}`
  try {
    const url = new URL(candidate)
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error()
    if (url.href.length > 500) throw new Error('Event website must be 500 characters or fewer.')
    return url.href
  } catch (error) {
    if (error.message?.includes('500 characters')) throw error
    throw new Error('Enter a valid event website.', { cause: error })
  }
}

function prepareEventPayload(event) {
  const title = event.title.trim()
  const description = event.description.trim()
  const locationName = event.locationName.trim()
  const address = event.address.trim()
  if (!title) throw new Error('Event title is required.')
  if (title.length > 120) throw new Error('Event title must be 120 characters or fewer.')
  if (description.length > 4000) throw new Error('Description must be 4,000 characters or fewer.')
  if (locationName.length > 160) throw new Error('Venue must be 160 characters or fewer.')
  if (address.length > 240) throw new Error('Address must be 240 characters or fewer.')
  if (!event.allDay && !event.startTime) throw new Error('Enter an event start time.')
  if (!event.allDay && Boolean(event.endDate) !== Boolean(event.endTime)) {
    throw new Error('Enter both an end date and end time, or leave both blank.')
  }

  const startAt = easternDateTimeToIso(event.startDate, event.allDay ? '00:00' : event.startTime)
  let endAt = null
  if (event.allDay && event.endDate) endAt = easternDateTimeToIso(event.endDate, '23:59')
  else if (!event.allDay && event.endDate && event.endTime) endAt = easternDateTimeToIso(event.endDate, event.endTime)
  if (endAt && new Date(endAt) <= new Date(startAt)) throw new Error('The event end must be after its start.')

  return {
    title,
    description: description || null,
    startAt,
    endAt,
    allDay: event.allDay,
    locationName: locationName || null,
    address: address || null,
    websiteUrl: normalizeEventWebsite(event.websiteUrl),
    category: normalizeEventCategory(event.category),
  }
}

function parseEventCsv(text) {
  let rows
  try {
    rows = parseCsvRows(text)
  } catch (error) {
    return { events: [], errors: [error.message] }
  }

  const populatedRows = rows.filter((row) => row.some((field) => field.trim()))
  if (populatedRows.length === 0) return { events: [], errors: ['The CSV file is empty.'] }
  const headers = populatedRows[0].map((header) => EVENT_CSV_HEADERS[normalizeCsvHeader(header)] ?? null)
  const errors = []
  for (const required of ['title', 'startDate']) {
    if (!headers.includes(required)) errors.push(`Missing required “${required === 'startDate' ? 'start_date' : required}” column.`)
  }
  const duplicates = headers.filter((header, index) => header && headers.indexOf(header) !== index)
  if (duplicates.length > 0) errors.push(`Duplicate column: ${[...new Set(duplicates)].join(', ')}.`)

  const dataRows = populatedRows.slice(1)
  if (dataRows.length === 0) errors.push('The CSV does not contain any event rows.')
  if (dataRows.length > EVENT_CSV_MAX_EVENTS) errors.push(`The CSV has ${dataRows.length} events; the maximum is ${EVENT_CSV_MAX_EVENTS}.`)
  if (errors.length > 0) return { events: [], errors }

  const events = []
  dataRows.slice(0, EVENT_CSV_MAX_EVENTS).forEach((row, index) => {
    const values = {}
    headers.forEach((header, columnIndex) => {
      if (header) values[header] = row[columnIndex]?.trim() ?? ''
    })
    const csvRow = index + 2
    try {
      const allDay = parseAllDay(values.allDay ?? '')
      const startDate = parseEventDate(values.startDate ?? '', 'Start date', true)
      const startTime = parseEventTime(values.startTime ?? '', 'Start time', !allDay)
      let endDate = parseEventDate(values.endDate ?? '', 'End date')
      const endTime = parseEventTime(values.endTime ?? '', 'End time')
      if (!endDate && endTime) endDate = startDate
      const event = {
        csvRow,
        title: values.title ?? '',
        category: normalizeEventCategory(values.category ?? ''),
        description: values.description ?? '',
        startDate,
        startTime,
        endDate,
        endTime,
        allDay,
        locationName: values.locationName ?? '',
        address: values.address ?? '',
        websiteUrl: values.websiteUrl ?? '',
      }
      events.push({ ...event, payload: prepareEventPayload(event) })
    } catch (error) {
      errors.push(`Row ${csvRow}: ${error.message}`)
    }
  })
  return { events, errors }
}

const staticMeetingDocuments = historicalMeetingDocuments
  .filter((document) => document.meeting_date >= getPublicRecordRetentionCutoff())
  .map((document) => ({
    ...document,
    download_url: historicalMeetingUrl(document),
  }))

const emptyNoticeForm = () => ({
  title: '',
  notice_type: 'Public notice',
  posted_at: new Date().toISOString().slice(0, 10),
  summary: '',
  body: '',
  deadline_at: '',
  expires_at: '',
  contact_name: '',
  contact_phone: '',
  submission_address: '',
  action_url: '',
  action_label: '',
  is_featured: false,
  status: 'draft',
})

const emptyMeetingForm = () => ({
  title: '',
  meeting_date: new Date().toISOString().slice(0, 10),
  meeting_type: 'Regular Meeting',
  document_type: 'Agenda',
  is_published: true,
})

const emptyZoningDocumentForm = () => ({
  title: '',
  description: '',
  external_url: '',
  is_published: true,
})

const emptyEmployeeFormDocumentForm = () => ({
  title: '',
  description: '',
  external_url: '',
  is_published: true,
})

const emptySupervisorForm = () => ({
  name: '',
  address_line_1: '',
  address_line_2: '',
  phone: '',
  image_url: '',
  image_alt: '',
})

const emptySiteRoleForm = () => ({
  department: '',
  role_title: '',
  person_name: '',
  email: '',
  secondary_email: '',
  phone: '',
})

const emptyAdminEventForm = () => ({
  title: '',
  category: 'Community',
  description: '',
  startDate: '',
  startTime: '',
  endDate: '',
  endTime: '',
  allDay: false,
  locationName: '',
  address: '',
  websiteUrl: '',
  status: 'pending',
  isPublished: false,
})

const navItems = [
  { label: 'Home', href: '/' },
  { label: 'About', href: '/about' },
  { label: 'County Departments', href: '/departments' },
  { label: 'Media', href: '/media' },
  { label: 'Elected Officials', href: '/elected-officials' },
  { label: 'Courts', href: '/courts' },
  { label: 'Airport', href: '/airport' },
]

const interiorPages = {
  '/about': {
    navTitle: 'About',
    eyebrow: 'About Lee County',
    title: 'Where Virginia Begins',
    intro: 'Discover the communities, government, natural resources, and opportunities that make Lee County a unique part of Southwest Virginia.',
    heading: 'A county grounded in place and community',
    overview: 'From our mountain landscape and historic communities to the people and businesses that call Lee County home, our county is built on a strong sense of place. This site connects residents, visitors, and businesses with county government and community resources.',
    cards: [
      { icon: 'building', title: 'County Government', text: 'Learn how Lee County government serves residents and supports our communities.' },
      { icon: 'resources', title: 'Community Resources', text: 'Find helpful information and connections for residents and visitors.' },
      { icon: 'briefcase', title: 'Business & Development', text: 'Explore resources for businesses, property development, and investment.' },
      { icon: 'map', title: 'Tourism & Outdoors', text: 'Discover the places, landscapes, and experiences found across Lee County.' },
    ],
  },
  '/departments': {
    navTitle: 'County Departments',
    eyebrow: 'Lee County Government',
    title: 'County Departments',
    intro: 'Find the offices, programs, and public services provided by Lee County government.',
    heading: 'County services, organized around you',
    overview: 'Use this directory to locate county departments and the information you need. Each department connects residents, property owners, businesses, and visitors with essential public services.',
    cards: services,
  },
  '/animal-control': {
    kind: 'animal-control',
    navTitle: 'Animal Control',
    eyebrow: 'Lee County Government',
    title: 'Animal Control',
    intro: 'Meet the Animal Control team, find office and pound information, and learn about surrender, reclaim, adoption, and animal-call procedures.',
  },
  '/central-accounting': {
    kind: 'central-accounting',
    navTitle: 'Central Accounting',
    eyebrow: 'Lee County Government',
    title: 'Central Accounting',
    intro: 'Find accounting office contacts, hours, responsibilities, payroll and personnel information, and employee forms.',
  },
  '/central-purchasing': {
    kind: 'central-purchasing',
    navTitle: 'Central Purchasing',
    eyebrow: 'Lee County Government',
    title: 'Central Purchasing',
    intro: 'Find Purchasing Department contacts, office hours, vendor registration information, and required vendor forms.',
  },
  '/employee-forms': {
    kind: 'employee-forms',
    navTitle: 'Employee Forms',
    eyebrow: 'Lee County Employees',
    title: 'Employee Forms',
    intro: 'Access enrollment, tax, payroll, insurance, and Virginia Retirement System forms and resources.',
  },
  '/county-administration': {
    kind: 'county-administration',
    navTitle: 'County Administration',
    eyebrow: 'Lee County Government',
    title: 'County Administration',
    intro: 'Learn about the office responsible for county operations, Board policy implementation, staff leadership, and coordination of public services.',
  },
  '/building-inspections': {
    kind: 'building-inspections',
    navTitle: 'Building & Inspections',
    eyebrow: 'Department of Building Safety / Inspection',
    title: 'Building & Inspections',
    intro: 'Find permit requirements, apply online, review inspection fees, and contact the Lee County building safety team.',
  },
  '/zoning-department': {
    kind: 'zoning-department',
    navTitle: 'Zoning Department',
    eyebrow: 'Planning, Zoning & Development',
    title: 'Zoning Department',
    intro: 'Find zoning permit requirements, application forms, fees, manufactured home procedures, and help for your property or project.',
  },
  '/litter-control-recycling': {
    kind: 'litter-control-recycling',
    navTitle: 'Litter Control & Recycling',
    eyebrow: 'Keep Lee County Beautiful',
    title: 'Litter Control & Recycling',
    intro: 'Learn how to report illegal dumping, dispose of solid waste, join county cleanup efforts, and help protect the natural beauty of Lee County.',
  },
  '/media': {
    navTitle: 'Media',
    eyebrow: 'News & Public Information',
    title: 'Media Center',
    intro: 'Stay informed with official notices, county meetings, announcements, calendars, and other public information.',
    heading: 'The latest from Lee County',
    overview: 'The media center brings together official county communications and timely public information. Check notices, meeting materials, important dates, and county updates in one place.',
    cards: [
      { icon: 'notice', title: 'Public Notices', text: 'Official notices, announcements, hearings, and public information.', href: '/public-notices' },
      { icon: 'meeting', title: 'Meetings & Agendas', text: 'Upcoming meetings, agendas, minutes, and public body information.', href: '/meeting-minutes' },
      { icon: 'calendar', title: 'County Calendar', text: 'Government meetings, community events, deadlines, and important dates.', href: '/calendar' },
      { icon: 'briefcase', title: 'Bid Notices', text: 'Current county bids, requests for proposals, and procurement opportunities.', href: '/bid-notices' },
      { icon: 'resources', title: 'News & Updates', text: 'County announcements, projects, and community information.' },
    ],
  },
  '/elected-officials': {
    navTitle: 'Elected Officials',
    eyebrow: 'Lee County Government',
    title: 'Elected Officials',
    intro: 'Connect with the public officials and constitutional offices serving the people of Lee County.',
    heading: 'Elected leadership and constitutional offices',
    overview: 'Connect with the Lee County Board of Supervisors and the five constitutional offices serving Lee County. Select an office below to open its official website or county information page.',
    cards: [
      { icon: 'people', title: 'Lee County Board of Supervisors', text: 'Meet the representatives serving Lee County’s five election districts.', href: '/board-of-supervisors' },
      { icon: 'form', title: 'Clerk of the Circuit Court', text: 'Phone: 276-346-7763', href: 'https://www.leeccc.com/' },
      { icon: 'budget', title: 'Commissioner of the Revenue', text: 'Phone: 276-346-7722', href: 'https://www.leecor.org/' },
      { icon: 'scales', title: "Commonwealth's Attorney", text: 'Phone: 276-346-1921', href: 'https://www.leecwa.com/' },
      { icon: 'shield', title: "Sheriff's Office", text: 'Phone: 276-346-7753', href: 'https://www.leecountysheriff.net/' },
      { icon: 'payment', title: 'Treasurer', text: 'Phone: 276-346-7716', href: 'https://www.leecountytreasurer.com/' },
    ],
  },
  '/board-of-supervisors': {
    kind: 'board-of-supervisors',
    navTitle: 'Board of Supervisors',
    eyebrow: 'Lee County Government',
    title: 'Board of Supervisors',
    intro: 'Meet the five elected representatives who set policy, adopt the county budget, and serve Lee County’s election districts.',
  },
  '/courts': {
    navTitle: 'Courts',
    eyebrow: 'Court Resources',
    title: 'Lee County Courts',
    intro: 'Find information and public resources for court services serving Lee County.',
    heading: 'Court information in one place',
    overview: 'Use these resources to locate court information, understand available services, and connect with the appropriate office. Specific case, filing, and schedule information should be confirmed with the relevant court.',
    cards: [
      { icon: 'people', title: 'Juvenile & Domestic Court Services', text: 'Local court-service information and contacts for juvenile and domestic matters.', href: 'https://www.leecova.com/juvenile-domestic-court-services' },
      { icon: 'columns', title: 'General District Court', text: 'Official Lee General District Court information, contacts, policies, and schedules.', href: 'https://www.vacourts.gov/courts/gd/lee/home' },
      { icon: 'people', title: 'Victim/Witness Assistance Program', text: 'Rights, court support, notifications, and resources for victims and witnesses.', href: '/victim-witness-program' },
      { icon: 'form', title: 'Circuit Court Clerk', text: 'Open the official Lee County Circuit Court Clerk website.', href: 'https://www.leeccc.com/' },
      { icon: 'search', title: 'Case Information', text: 'Search official Virginia court case status and information resources.', href: 'https://www.vacourts.gov/caseinfo/home' },
      { icon: 'scales', title: 'Court Information', text: 'General information about Virginia’s courts and judicial system.', href: 'https://www.vacourts.gov/courts/home' },
      { icon: 'form', title: 'Records & Forms', text: 'Access official Virginia court forms and filing resources.', href: 'https://www.vacourts.gov/forms/home' },
      { icon: 'calendar', title: 'Schedules & Calendars', text: 'View the current Lee General District Court schedule.', href: 'https://www.vacourts.gov/courts/gd/lee/home' },
    ],
  },
  '/victim-witness-program': {
    kind: 'victim-witness-program',
    navTitle: 'Victim/Witness Assistance',
    eyebrow: 'Support, Information & Advocacy',
    title: 'Victim/Witness Assistance Program',
    intro: 'Get help understanding your rights, preparing for court, receiving case notifications, seeking protection, and connecting with financial and support resources.',
  },
  '/airport': {
    navTitle: 'Airport',
    eyebrow: 'Community & Economic Development',
    title: 'Lee County Airport',
    intro: 'Learn about the Lee County Airport and the aviation resources available to our community.',
    heading: 'Connecting Lee County to opportunity',
    overview: 'The Lee County Airport is part of the county’s wider community and economic development network. Find general airport information and connections to business, tourism, and regional resources.',
    cards: [
      { icon: 'map', title: 'Airport Information', text: 'General information and resources for the Lee County Airport.' },
      { icon: 'resources', title: 'Aviation Resources', text: 'Connect with aviation information available in the community.' },
      { icon: 'briefcase', title: 'Business & Development', text: 'Explore business and economic development resources in Lee County.' },
      { icon: 'link', title: 'Tourism & Community', text: 'Discover community connections, destinations, and visitor resources.' },
    ],
  },
  '/calendar': {
    kind: 'calendar',
    navTitle: 'Calendar',
    eyebrow: 'Lee County Calendar',
    title: 'County Calendar',
    intro: 'View upcoming government meetings, community events, deadlines, and other important dates across Lee County.',
  },
  '/public-notices': {
    kind: 'documents',
    category: 'Public Notices',
    navTitle: 'Public Notices',
    eyebrow: 'Official County Information',
    title: 'Public Notices',
    intro: 'Access official notices, announcements, public hearings, and other important information from Lee County.',
  },
  '/documents': {
    kind: 'documents',
    category: null,
    navTitle: 'Documents',
    eyebrow: 'County Records & Resources',
    title: 'Document Library',
    intro: 'Browse published notices, meeting records, bids, budgets, forms, reports, policies, and other Lee County documents.',
  },
  '/meeting-minutes': {
    kind: 'meetings',
    category: 'Meeting Minutes',
    navTitle: 'Meetings & Agendas',
    eyebrow: 'Meetings & Agendas',
    title: 'Meetings & Agendas',
    intro: 'Search the past three years of Lee County Board of Supervisors agendas, approved minutes, and audio recordings.',
  },
  '/bid-notices': {
    kind: 'documents',
    category: 'Bid Notices',
    navTitle: 'Bid Notices',
    eyebrow: 'Procurement Opportunities',
    title: 'Bid Notices',
    intro: 'View current Lee County bids, requests for proposals, and procurement documents.',
  },
  '/county-budgets': {
    kind: 'documents',
    category: 'County Budgets',
    navTitle: 'County Budgets',
    eyebrow: 'Financial Information',
    title: 'County Budgets',
    intro: 'Review published county budgets and related public financial documents.',
  },
}

const documentCategories = [
  'Public Notices',
  'Meeting Minutes',
  'Bid Notices',
  'County Budgets',
  'Forms',
  'Reports',
  'Policies',
  'Other',
]

function Icon({ name, size = 24 }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: '1.8', strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }
  const icons = {
    notice: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M13.7 21h-3.4" /></>,
    meeting: <><rect x="3" y="5" width="18" height="15" rx="2" /><path d="M16 3v4M8 3v4M3 10h18M8 14h.01M12 14h.01M16 14h.01" /></>,
    calendar: <><rect x="3" y="4" width="18" height="17" rx="2" /><path d="M16 2v4M8 2v4M3 9h18" /><path d="m9 15 2 2 4-4" /></>,
    briefcase: <><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12h18M10 12v2h4v-2" /></>,
    building: <><path d="M4 21h16M6 21V6l6-3 6 3v15" /><path d="M9 9h.01M15 9h.01M9 13h.01M15 13h.01M10 21v-4h4v4" /></>,
    inspection: <><path d="M4 21V4a1 1 0 0 1 1-1h10l5 5v13" /><path d="M14 3v6h6M8 13h8M8 17h5" /><path d="m6.5 9 1 1 2-2" /></>,
    zoning: <><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /><path d="M14 21v-7h7" /></>,
    map: <><polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21 3 6" /><path d="M9 3v15M15 6v15" /></>,
    recycle: <><path d="m7 19-2-3 2-3M5 16h5M9 5l2-2 2 2M11 3l2.5 4.5M19 13l1 3-3 1M20 16h-5" /><path d="M8 8 5.5 12M16 8l2.5 4" /></>,
    departments: <><path d="M3 21h18M5 21V8l7-4 7 4v13" /><path d="M8 11h2M14 11h2M8 15h2M14 15h2" /></>,
    people: <><circle cx="9" cy="8" r="3" /><path d="M3 20a6 6 0 0 1 12 0M16 4.5a3 3 0 0 1 0 5.5M17 14a5 5 0 0 1 4 5" /></>,
    columns: <><path d="M3 21h18M5 18h14M6 8v8M10 8v8M14 8v8M18 8v8M4 6l8-4 8 4z" /></>,
    scales: <><path d="M12 3v18M7 21h10M5 6h14M5 6l-3 7h6L5 6ZM19 6l-3 7h6l-3-7Z" /></>,
    resources: <><circle cx="12" cy="12" r="9" /><path d="M12 8v4l3 2M12 3v2M21 12h-2M5 12H3M12 19v2" /></>,
    link: <><path d="M10 13a5 5 0 0 0 7.1.1l2-2a5 5 0 0 0-7.1-7.1l-1.1 1.1" /><path d="M14 11a5 5 0 0 0-7.1-.1l-2 2A5 5 0 0 0 12 20l1.1-1.1" /></>,
    employment: <><circle cx="9" cy="7" r="4" /><path d="M2 21a7 7 0 0 1 14 0M16 11l2 2 4-4" /></>,
    form: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6M8 13h8M8 17h6" /></>,
    payment: <><rect x="2" y="5" width="20" height="14" rx="2" /><path d="M2 10h20M6 15h4" /></>,
    property: <><path d="m3 11 9-8 9 8" /><path d="M5 10v11h14V10M9 21v-6h6v6" /></>,
    budget: <><path d="M4 22V10M10 22V2M16 22v-7M22 22V6" /></>,
    audit: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h8" /><path d="M14 2v6h6v5M8 13h4M8 17h3" /><circle cx="17" cy="17" r="3" /><path d="m19.2 19.2 2.3 2.3" /></>,
    disbursement: <><rect x="2" y="6" width="20" height="14" rx="2" /><path d="M16 2v4M8 2v4M2 11h20M8 15h3" /></>,
    code: <><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z" /><path d="M9 7h7M9 11h7" /></>,
    arrow: <><path d="M5 12h14M13 6l6 6-6 6" /></>,
    search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
    chevron: <path d="m9 18 6-6-6-6" />,
    pin: <><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="2.5" /></>,
    phone: <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.8a2 2 0 0 1-.4 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4 13 13 0 0 0 2.8.7 2 2 0 0 1 1.7 2Z" />,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></>,
    mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>,
    audio: <><path d="M9 18V5l10-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="16" cy="16" r="3" /></>,
    external: <><path d="M15 3h6v6M10 14 21 3" /><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /></>,
    road: <><path d="M8 3 6 21M16 3l2 18M12 4v3M12 10v4M12 17v3" /></>,
    water: <path d="M12 2s7 7.1 7 12a7 7 0 0 1-14 0c0-4.9 7-12 7-12Z" />,
    shield: <><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" /><path d="m9 12 2 2 4-4" /></>,
  }
  return <svg {...common}>{icons[name] || icons.arrow}</svg>
}

function ArrowLink({ children, href = '#' }) {
  return <a className="arrow-link" href={sitePath(href)}><span>{children}</span><Icon name="arrow" size={19} /></a>
}

function PageHero({ page }) {
  return (
    <section className="interior-hero">
      <div className="interior-hero-pattern" aria-hidden="true" />
      <div className="container interior-hero-content">
        <nav className="breadcrumbs" aria-label="Breadcrumb"><a href={sitePath('/')}>Home</a><Icon name="chevron" size={14} /><span>{page.navTitle}</span></nav>
        <p className="eyebrow light">{page.eyebrow}</p>
        <h1>{page.title}</h1>
        <p>{page.intro}</p>
      </div>
    </section>
  )
}

function formatDocumentDate(value) {
  if (!value) return ''
  const [year, month, day] = value.split('-').map(Number)
  return new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(year, month - 1, day))
}

function formatNoticeDeadline(value) {
  if (!value) return ''
  const localMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/)
  const date = localMatch
    ? new Date(Number(localMatch[1]), Number(localMatch[2]) - 1, Number(localMatch[3]), Number(localMatch[4]), Number(localMatch[5]))
    : new Date(value)
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

function getPublicRecordRetentionCutoff() {
  const cutoff = new Date()
  cutoff.setFullYear(cutoff.getFullYear() - PUBLIC_RECORD_RETENTION_YEARS)
  const year = cutoff.getFullYear()
  const month = String(cutoff.getMonth() + 1).padStart(2, '0')
  const day = String(cutoff.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function isRetainedPublicNotice(notice, cutoff = getPublicRecordRetentionCutoff()) {
  const noticeDate = notice.posted_at || notice.published_at?.slice(0, 10) || notice.created_at?.slice(0, 10)
  return Boolean(noticeDate && noticeDate >= cutoff)
}

function toDateTimeLocal(value) {
  if (!value) return ''
  const localMatch = value.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/)
  if (localMatch && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(value)) return `${localMatch[1]}T${localMatch[2]}`
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(value)).reduce((result, part) => ({ ...result, [part.type]: part.value }), {})
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`
}

function adminEventFormFromRecord(item) {
  const start = toDateTimeLocal(item.start_at)
  const end = toDateTimeLocal(item.end_at)
  const category = EVENT_CATEGORIES.find((option) => option.toLowerCase() === item.category?.trim().toLowerCase()) || 'Other'
  return {
    title: item.title || '',
    category,
    description: item.description || '',
    startDate: start.slice(0, 10),
    startTime: item.all_day ? '' : start.slice(11, 16),
    endDate: end.slice(0, 10),
    endTime: item.all_day ? '' : end.slice(11, 16),
    allDay: Boolean(item.all_day),
    locationName: item.location_name || '',
    address: item.address || '',
    websiteUrl: item.website_url || '',
    status: item.status || 'pending',
    isPublished: Boolean(item.is_published),
  }
}

function formatAdminEventSchedule(item) {
  if (!item.start_at) return 'Date not set'
  const start = new Date(item.start_at)
  const date = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(start)
  if (item.all_day) return `${date} · All day`
  const time = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour: 'numeric',
    minute: '2-digit',
  }).format(start)
  return `${date} · ${time} ET`
}

function adminEventContact(item) {
  const contact = item.event_submission_contacts
  return Array.isArray(contact) ? contact[0] : contact
}

function noticeIcon(notice) {
  if (notice.icon) return notice.icon
  const label = `${notice.notice_type} ${notice.title}`.toLowerCase()
  if (label.includes('proposal') || label.includes('bid')) return 'briefcase'
  if (label.includes('survey') || label.includes('input')) return 'road'
  if (label.includes('well')) return 'water'
  if (label.includes('statement')) return 'shield'
  if (label.includes('hearing')) return 'meeting'
  return 'notice'
}

function slugify(value) {
  return value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90) || 'notice'
}

function formatFileSize(bytes) {
  if (!Number.isFinite(bytes)) return ''
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function getDocumentMimeType(file) {
  if (file.type) return file.type
  const extension = file.name.split('.').pop()?.toLowerCase()
  const types = {
    pdf: 'application/pdf',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    csv: 'text/csv',
    txt: 'text/plain',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
  }
  return types[extension] || ''
}

async function withSupervisorImageUrls(supervisors) {
  return Promise.all((supervisors || []).map(async (supervisor) => {
    if (!supervisor.image_path || !supabase) {
      return { ...supervisor, imageDisplayUrl: supervisor.image_url || SUPERVISOR_FALLBACK_IMAGE_URL }
    }
    const { data } = await supabase.storage
      .from(DOCUMENT_BUCKET)
      .createSignedUrl(supervisor.image_path, 3600)
    return { ...supervisor, imageDisplayUrl: data?.signedUrl || supervisor.image_url || SUPERVISOR_FALLBACK_IMAGE_URL }
  }))
}

function PublicDocumentLibrary({ page }) {
  const [documents, setDocuments] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const requestedCategory = new URLSearchParams(window.location.search).get('category')
  const selectedCategory = page.category || (documentCategories.includes(requestedCategory) ? requestedCategory : null)
  const isAllDocuments = !selectedCategory
  const resultsTitle = isAllDocuments ? 'All documents' : selectedCategory

  useEffect(() => {
    let active = true

    async function loadDocuments() {
      setLoading(true)
      setError('')

      if (!supabase) {
        setError('The document library is not connected yet.')
        setLoading(false)
        return
      }

      let query = supabase
        .from('county_documents')
        .select('id,title,description,category,document_date,file_name,storage_path,mime_type,file_size')
        .eq('is_published', true)

      if (selectedCategory) query = query.eq('category', selectedCategory)

      const { data, error: queryError } = await query
        .order('document_date', { ascending: false })
        .order('created_at', { ascending: false })

      if (!active) return
      if (queryError) {
        setError('The document library is being configured. Please check back soon.')
        setLoading(false)
        return
      }

      const withUrls = await Promise.all((data || []).map(async (document) => {
        const { data: signedData } = await supabase.storage
          .from(DOCUMENT_BUCKET)
          .createSignedUrl(document.storage_path, 3600, { download: document.file_name })
        return { ...document, downloadUrl: signedData?.signedUrl || '' }
      }))

      if (active) {
        setDocuments(withUrls)
        setLoading(false)
      }
    }

    loadDocuments()
    return () => { active = false }
  }, [selectedCategory])

  return (
    <main id="main-content" className="interior-page">
      <PageHero page={page} />
      <section className="section document-library-section">
        <div className="container document-library-layout">
          <aside className="document-sidebar">
            <p className="eyebrow">Public Information</p>
            <h2>Document library</h2>
            <nav aria-label="Document categories">
              <a className={isAllDocuments ? 'active' : ''} href={sitePath('/documents')}>All Documents</a>
              <a className={selectedCategory === 'Public Notices' ? 'active' : ''} href={sitePath('/public-notices')}>Public Notices</a>
              <a className={selectedCategory === 'Meeting Minutes' ? 'active' : ''} href={sitePath('/meeting-minutes')}>Meeting Minutes</a>
              <a className={selectedCategory === 'Bid Notices' ? 'active' : ''} href={sitePath('/bid-notices')}>Bid Notices</a>
              <a className={selectedCategory === 'County Budgets' ? 'active' : ''} href={sitePath('/county-budgets')}>County Budgets</a>
              <a className={selectedCategory === 'Forms' ? 'active' : ''} href={sitePath('/documents?category=Forms')}>Forms</a>
              <a className={selectedCategory === 'Reports' ? 'active' : ''} href={sitePath('/documents?category=Reports')}>Reports</a>
              <a className={selectedCategory === 'Policies' ? 'active' : ''} href={sitePath('/documents?category=Policies')}>Policies</a>
              <a className={selectedCategory === 'Other' ? 'active' : ''} href={sitePath('/documents?category=Other')}>Other</a>
            </nav>
          </aside>
          <div className="document-results">
            <div className="document-results-heading"><div><p className="eyebrow">Published Records</p><h2>{resultsTitle}</h2></div><span>{loading ? 'Loading…' : `${documents.length} document${documents.length === 1 ? '' : 's'}`}</span></div>
            {error && <div className="document-state" role="status"><Icon name="notice" size={28} /><h3>Documents unavailable</h3><p>{error}</p></div>}
            {!error && !loading && documents.length === 0 && <div className="document-state" role="status"><Icon name="form" size={28} /><h3>No documents published yet</h3><p>{isAllDocuments ? 'General county documents will appear here after they are published. Use the categories to browse notices, meeting records, bid notices, and budgets.' : `Published ${selectedCategory.toLowerCase()} will appear here.`}</p></div>}
            {!error && documents.length > 0 && <div className="document-list">
              {documents.map((document) => (
                <article className="document-row" key={document.id}>
                  <span className="document-type"><Icon name="form" size={24} /></span>
                  <div><p>{isAllDocuments && `${document.category} · `}{formatDocumentDate(document.document_date)} · {formatFileSize(document.file_size)}</p><h3>{document.title}</h3>{document.description && <span>{document.description}</span>}<small>{document.file_name}</small></div>
                  {document.downloadUrl ? <a href={document.downloadUrl} target="_blank" rel="noreferrer">Download <Icon name="arrow" size={17} /></a> : <span className="download-unavailable">Unavailable</span>}
                </article>
              ))}
            </div>}
          </div>
        </div>
      </section>
    </main>
  )
}

function PublicNoticesPage({ page, siteRoles }) {
  const [notices, setNotices] = useState(isSupabaseConfigured ? [] : fallbackPublicNotices.filter((notice) => isRetainedPublicNotice(notice)))
  const [loading, setLoading] = useState(isSupabaseConfigured)
  const [loadError, setLoadError] = useState('')
  const countyAdministrator = getSiteRole(siteRoles, 'county_administrator')

  useEffect(() => {
    let active = true
    if (!supabase) return undefined

    async function loadNotices() {
      const today = new Date().toISOString().slice(0, 10)
      const retentionCutoff = getPublicRecordRetentionCutoff()
      const { data, error } = await supabase
        .from('public_notices')
        .select('id,slug,title,notice_type,summary,body,posted_at,deadline_at,expires_at,contact_name,contact_phone,submission_address,action_url,action_label,attachment_name,attachment_path,attachment_size,is_featured,status,published_at,created_at')
        .eq('status', 'published')
        .or(`expires_at.is.null,expires_at.gte.${today}`)
        .or(`posted_at.gte.${retentionCutoff},and(posted_at.is.null,published_at.gte.${retentionCutoff}),and(posted_at.is.null,published_at.is.null,created_at.gte.${retentionCutoff})`)
        .order('is_featured', { ascending: false })
        .order('posted_at', { ascending: false })

      if (!active) return
      if (error) {
        setNotices([])
        setLoadError('Current notices could not be loaded. Please try again shortly or contact County Administration.')
        setLoading(false)
        return
      }

      const retainedNotices = (data || []).filter((notice) => isRetainedPublicNotice(notice, retentionCutoff))
      const noticesWithFiles = await Promise.all(retainedNotices.map(async (notice) => {
        if (!notice.attachment_path) return notice
        const { data: signedData } = await supabase.storage
          .from(DOCUMENT_BUCKET)
          .createSignedUrl(notice.attachment_path, 3600, { download: notice.attachment_name })
        return { ...notice, attachment_url: signedData?.signedUrl || '' }
      }))

      if (active) {
        setNotices(noticesWithFiles)
        setLoading(false)
      }
    }

    loadNotices()
    return () => { active = false }
  }, [])

  const boardStatements = notices.filter((notice) => notice.notice_type === 'Board statement')
  const currentNotices = notices.filter((notice) => notice.notice_type !== 'Board statement')

  return (
    <main id="main-content" className="interior-page public-notices-page">
      <PageHero page={page} />

      <section className="notice-resources" aria-labelledby="notice-resources-heading">
        <div className="container notice-resources-inner">
          <div className="notice-resources-heading">
            <p className="eyebrow">Official resources</p>
            <h2 id="notice-resources-heading">Frequently requested documents</h2>
          </div>
          <div className="notice-resource-links">
            {publicNoticeResources.map((resource) => (
              <a href={resource.href} download={resource.download || undefined} target={resource.download ? undefined : '_blank'} rel={resource.download ? undefined : 'noreferrer'} key={resource.title}>
                <span className="notice-resource-icon"><Icon name={resource.icon} size={25} /></span>
                <span><strong>{resource.title}</strong><small>{resource.text}</small><em>{resource.label}</em></span>
                <Icon name={resource.download ? 'form' : 'external'} size={18} />
              </a>
            ))}
          </div>
        </div>
      </section>

      <section className="section notices-section" aria-labelledby="current-notices-heading">
        <div className="container notices-layout">
          <aside className="notices-sidebar">
            <p className="eyebrow">Public information</p>
            <h2 id="current-notices-heading">Current notices</h2>
            <p>Official announcements, opportunities, and requests for public participation from Lee County and its partners.</p>
            {currentNotices.length > 0 && <nav aria-label="Notices on this page">
              {currentNotices.map((notice) => <a href={`#${notice.slug || notice.id}`} key={notice.id}>{notice.title}</a>)}
            </nav>}
          </aside>

          <div className="notices-list">
            {loading && <div className="document-state" role="status"><p>Loading current notices…</p></div>}
            {!loading && loadError && <div className="document-state" role="status"><Icon name="notice" size={28} /><h3>Notices temporarily unavailable</h3><p>{loadError}</p></div>}
            {!loading && !loadError && currentNotices.length === 0 && <div className="document-state"><Icon name="notice" size={28} /><h3>No current notices</h3><p>New notices will appear here as they are published.</p></div>}
            {!loading && currentNotices.map((notice) => {
              const actionUrl = notice.attachment_url || notice.action_url
              const actionLabel = notice.action_label || (notice.attachment_path ? 'Download attachment' : 'Learn more')
              return (
              <article className={`notice-card${notice.is_featured ? ' notice-card-featured' : ''}`} id={notice.slug || notice.id} key={notice.id}>
                <div className="notice-card-topline">
                  <span className="notice-card-icon"><Icon name={noticeIcon(notice)} size={25} /></span>
                  <span className="notice-type">{notice.notice_type}</span>
                  {notice.posted_at && <time dateTime={notice.posted_at}>{formatDocumentDate(notice.posted_at)}</time>}
                </div>
                <h3>{notice.title}</h3>
                <p className="notice-summary">{notice.summary}</p>
                {notice.body && <p>{notice.body}</p>}

                {(notice.deadline_at || notice.contact_name || notice.submission_address) && <dl className="notice-facts">
                  {notice.deadline_at && <div><dt>Deadline</dt><dd>{formatNoticeDeadline(notice.deadline_at)}</dd></div>}
                  {(notice.contact_name || notice.contact_phone) && <div><dt>Contact</dt><dd>{notice.contact_name}{notice.contact_phone && <><br /><a href={`tel:${notice.contact_phone.replace(/\D/g, '')}`}>{notice.contact_phone}</a></>}</dd></div>}
                  {notice.submission_address && <div><dt>Submit to</dt><dd>{notice.submission_address}</dd></div>}
                </dl>}

                {actionUrl && <a className="notice-action" href={actionUrl} target="_blank" rel="noreferrer">{actionLabel}<Icon name={notice.attachment_path || actionUrl.toLowerCase().includes('.pdf') ? 'external' : 'arrow'} size={18} /></a>}
              </article>
            )})}
          </div>
        </div>
      </section>

      {boardStatements.map((statement) => <section className="notice-statement" aria-labelledby={`statement-${statement.id}`} key={statement.id}>
          <div className="container notice-statement-inner">
            <span className="notice-statement-icon"><Icon name="shield" size={31} /></span>
            <div><p className="eyebrow light">Statement from the Board</p><h2 id={`statement-${statement.id}`}>{statement.title}</h2><p>{statement.summary}</p>{statement.body && <p>{statement.body}</p>}</div>
          </div>
        </section>)}

      <section className="notice-help">
        <div className="container notice-help-inner">
          <div><p className="eyebrow">Questions about a notice?</p><h2>Contact County Administration</h2><p>County staff can help you locate a document or connect with the office responsible for a notice.</p></div>
          <div className="notice-help-actions">{countyAdministrator.phone && <a href={phoneHref(countyAdministrator.phone)}><Icon name="phone" size={18} />{countyAdministrator.phone}</a>}<a href={sitePath('/documents')}>Browse all documents<Icon name="arrow" size={18} /></a></div>
        </div>
      </section>
    </main>
  )
}

function MeetingAudioPlayer({ document }) {
  const [playbackState, setPlaybackState] = useState('idle')
  const label = `Audio recording${document.part ? ` part ${document.part}` : ''}`

  return (
    <div className="meeting-audio-recording">
      <div className="meeting-audio-heading"><Icon name="audio" size={18} /><span>Audio{document.part ? ` · Part ${document.part}` : ''}</span><a href={document.download_url} target="_blank" rel="noreferrer" aria-label={`Open ${label.toLowerCase()} in a new tab`}><Icon name="external" size={15} /></a></div>
      <div className="meeting-audio-player">
        <audio
          controls
          preload="none"
          src={document.download_url}
          aria-label={label}
          onPlay={() => setPlaybackState('loading')}
          onPlaying={() => setPlaybackState('playing')}
          onWaiting={() => setPlaybackState((current) => current === 'idle' ? current : 'loading')}
          onStalled={() => setPlaybackState((current) => current === 'idle' ? current : 'loading')}
          onPause={() => setPlaybackState('idle')}
          onEnded={() => setPlaybackState('idle')}
          onError={() => setPlaybackState('error')}
        >
          Your browser does not support audio playback.
        </audio>
        {playbackState === 'loading' && <p className="meeting-audio-status" role="status" aria-live="polite"><span className="meeting-audio-spinner" aria-hidden="true" />Loading recording…</p>}
        {playbackState === 'error' && <p className="meeting-audio-status error" role="alert">This recording could not be loaded. Try opening it in a new tab.</p>}
      </div>
    </div>
  )
}

function MeetingArchivePage({ page }) {
  const [documents, setDocuments] = useState(staticMeetingDocuments)
  const [loading, setLoading] = useState(isSupabaseConfigured)
  const [error, setError] = useState('')
  const [year, setYear] = useState(String(new Date().getFullYear()))
  const [documentType, setDocumentType] = useState('all')
  const [meetingType, setMeetingType] = useState('all')
  const [search, setSearch] = useState('')

  useEffect(() => {
    let active = true
    if (!supabase) return undefined

    async function loadMeetingDocuments() {
      const retentionCutoff = getPublicRecordRetentionCutoff()
      const { data, error: queryError } = await supabase
        .from('meeting_documents')
        .select('id,title,meeting_date,meeting_type,document_type,external_url,file_name,storage_path,file_size')
        .eq('is_published', true)
        .gte('meeting_date', retentionCutoff)
        .order('meeting_date', { ascending: false })
        .order('document_type', { ascending: true })

      if (!active) return
      if (queryError) {
        setError('Recently added records could not be checked right now. The retained three-year archive is still available below.')
        setLoading(false)
        return
      }

      const withUrls = await Promise.all((data || []).map(async (document) => {
        if (!document.storage_path) return { ...document, download_url: document.external_url || '' }
        const { data: signedData } = await supabase.storage
          .from(DOCUMENT_BUCKET)
          .createSignedUrl(document.storage_path, 3600, { download: document.file_name })
        return { ...document, source: 'database', download_url: signedData?.signedUrl || document.external_url || '' }
      }))

      if (active) {
        const databaseKeys = new Set(withUrls.map(meetingDocumentIdentity))
        const historicalFallbacks = staticMeetingDocuments.filter((document) => !databaseKeys.has(meetingDocumentIdentity(document)))
        setDocuments([...withUrls, ...historicalFallbacks].sort((a, b) => b.meeting_date.localeCompare(a.meeting_date) || a.document_type.localeCompare(b.document_type)))
        setLoading(false)
      }
    }

    loadMeetingDocuments()
    return () => { active = false }
  }, [])

  const yearCounts = documents.reduce((counts, document) => {
    const documentYear = document.meeting_date?.slice(0, 4)
    if (documentYear) counts[documentYear] = (counts[documentYear] || 0) + 1
    return counts
  }, {})

  const availableMeetingTypes = [...new Set(documents.map((document) => document.meeting_type).filter(Boolean))].sort()
  const cleanSearch = search.trim().toLowerCase()
  const filteredDocuments = documents.filter((document) => {
    if (document.meeting_date?.slice(0, 4) !== year) return false
    if (documentType !== 'all' && document.document_type.toLowerCase() !== documentType) return false
    if (meetingType !== 'all' && document.meeting_type !== meetingType) return false
    if (!cleanSearch) return true
    return `${document.title} ${document.meeting_type} ${formatDocumentDate(document.meeting_date)}`.toLowerCase().includes(cleanSearch)
  })

  const meetingGroups = filteredDocuments.reduce((groups, document) => {
    const key = `${document.meeting_date}|${document.meeting_type}`
    if (!groups[key]) groups[key] = { meeting_date: document.meeting_date, meeting_type: document.meeting_type, documents: [] }
    groups[key].documents.push(document)
    return groups
  }, {})
  const groupedMeetings = Object.values(meetingGroups).sort((a, b) => b.meeting_date.localeCompare(a.meeting_date) || a.meeting_type.localeCompare(b.meeting_type))

  return (
    <main id="main-content" className="interior-page meeting-archive-page">
      <PageHero page={page} />
      <section className="meeting-year-bar" aria-labelledby="meeting-years-heading">
        <div className="container">
          <div className="meeting-year-heading"><div><p className="eyebrow">Public record archive</p><h2 id="meeting-years-heading">Browse by year</h2></div><p>Agendas, approved minutes, and available audio recordings are organized by meeting date.</p></div>
          <div className="meeting-year-list" role="list" aria-label="Meeting archive years">
            {meetingYears.map((item) => <button type="button" className={year === String(item) ? 'active' : ''} onClick={() => setYear(String(item))} aria-pressed={year === String(item)} key={item}><strong>{item}</strong><span>{yearCounts[item] || 0} files</span></button>)}
          </div>
        </div>
      </section>

      <section className="section meeting-records-section" aria-labelledby="meeting-records-heading">
        <div className="container">
          <div className="meeting-results-heading"><div><p className="eyebrow">Board of Supervisors</p><h2 id="meeting-records-heading">{year} meeting records</h2></div><span>{filteredDocuments.length} document{filteredDocuments.length === 1 ? '' : 's'}</span></div>

          <div className="meeting-filters" aria-label="Meeting record filters">
            <label>Record type<select value={documentType} onChange={(event) => setDocumentType(event.target.value)}><option value="all">All records</option><option value="agenda">Agendas only</option><option value="minutes">Minutes only</option><option value="audio">Audio only</option></select></label>
            <label>Meeting type<select value={meetingType} onChange={(event) => setMeetingType(event.target.value)}><option value="all">All meeting types</option>{availableMeetingTypes.map((type) => <option key={type}>{type}</option>)}</select></label>
            <label className="meeting-search"><span>Search this year</span><div><Icon name="search" size={18} /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search meetings" /></div></label>
            {(documentType !== 'all' || meetingType !== 'all' || search) && <button type="button" className="clear-meeting-filters" onClick={() => { setDocumentType('all'); setMeetingType('all'); setSearch('') }}>Clear filters</button>}
          </div>

          {loading && <p className="meeting-sync-status" role="status">Checking for newly published records…</p>}
          {error && <div className="meeting-archive-note" role="status"><Icon name="notice" size={19} /><p>{error}</p></div>}
          {groupedMeetings.length === 0 && <div className="document-state"><Icon name="meeting" size={28} /><h3>No matching records for {year}</h3><p>Try another year or clear the filters. Records will appear here as they are published.</p></div>}
          {groupedMeetings.length > 0 && <div className="meeting-record-list">
            {groupedMeetings.map((meeting) => {
              const [meetingYear, meetingMonth, meetingDay] = meeting.meeting_date.split('-').map(Number)
              const meetingDate = new Date(meetingYear, meetingMonth - 1, meetingDay)
              return <article className="meeting-record" key={`${meeting.meeting_date}-${meeting.meeting_type}`}>
                <div className="meeting-date-block"><span>{new Intl.DateTimeFormat('en-US', { month: 'short' }).format(meetingDate)}</span><strong>{meetingDay}</strong><small>{meetingYear}</small></div>
                <div className="meeting-record-copy"><p>Lee County Board of Supervisors</p><h3>{meeting.meeting_type}</h3><time dateTime={meeting.meeting_date}>{formatDocumentDate(meeting.meeting_date)}</time></div>
                <div className="meeting-document-actions">{meeting.documents.map((document) => {
                  if (!document.download_url) return <span className="meeting-file-unavailable" key={document.id}>{document.document_type} unavailable</span>
                  if (document.document_type === 'Audio') return <MeetingAudioPlayer document={document} key={document.id} />
                  return <a className={document.document_type.toLowerCase()} href={document.download_url} target="_blank" rel="noreferrer" key={document.id}><Icon name="form" size={18} /><span>{document.document_type}<small>{document.file_size ? formatFileSize(document.file_size) : 'PDF'}</small></span><Icon name="external" size={15} /></a>
                })}</div>
              </article>
            })}
          </div>}
        </div>
      </section>
    </main>
  )
}

function CountyCalendarPage({ page }) {
  const [events, setEvents] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [dateFilter, setDateFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [submissionMode, setSubmissionMode] = useState('single')
  const [allDay, setAllDay] = useState(false)
  const [submissionStatus, setSubmissionStatus] = useState('idle')
  const [submissionMessage, setSubmissionMessage] = useState('')
  const [csvEvents, setCsvEvents] = useState([])
  const [csvErrors, setCsvErrors] = useState([])
  const [csvFileName, setCsvFileName] = useState('')

  useEffect(() => {
    let active = true

    async function loadEvents() {
      if (!supabase) {
        setError('The county calendar is not connected yet.')
        setLoading(false)
        return
      }

      const cutoff = new Date()
      cutoff.setHours(0, 0, 0, 0)
      const { data, error: queryError } = await supabase
        .from('events')
        .select('id,title,description,start_at,end_at,all_day,location_name,address,category')
        .eq('status', 'approved')
        .eq('is_published', true)
        .gte('start_at', cutoff.toISOString())
        .order('start_at', { ascending: true })
        .limit(50)

      if (!active) return
      if (queryError) setError('The calendar could not be loaded right now.')
      else setEvents(data || [])
      setLoading(false)
    }

    loadEvents()
    return () => { active = false }
  }, [])

  const categoryOptions = [...EVENT_CATEGORIES]
  events.forEach((event) => {
    const category = event.category?.trim()
    if (category && !categoryOptions.some((option) => option.toLowerCase() === category.toLowerCase())) {
      categoryOptions.push(category)
    }
  })

  const normalizedSearch = search.trim().toLowerCase()
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const filteredEvents = events.filter((event) => {
    const eventCategory = event.category?.trim().toLowerCase() || ''
    const matchesCategory = categoryFilter === 'all' || eventCategory === categoryFilter.toLowerCase()
    const searchableText = [event.title, event.description, event.location_name, event.address, event.category]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    const matchesSearch = !normalizedSearch || searchableText.includes(normalizedSearch)

    let matchesDate = true
    if (dateFilter !== 'all') {
      const rangeEnd = new Date(today)
      rangeEnd.setDate(rangeEnd.getDate() + Number(dateFilter))
      const eventStart = new Date(event.start_at)
      matchesDate = eventStart >= today && eventStart < rangeEnd
    }

    return matchesCategory && matchesSearch && matchesDate
  })
  const hasActiveFilters = categoryFilter !== 'all' || dateFilter !== 'all' || Boolean(normalizedSearch)

  function clearFilters() {
    setCategoryFilter('all')
    setDateFilter('all')
    setSearch('')
  }

  function changeSubmissionMode(mode) {
    setSubmissionMode(mode)
    setSubmissionStatus('idle')
    setSubmissionMessage('')
  }

  async function handleCsvFile(event) {
    const [file] = event.target.files
    setCsvEvents([])
    setCsvErrors([])
    setCsvFileName(file?.name || '')
    setSubmissionStatus('idle')
    setSubmissionMessage('')
    if (!file) return
    if (file.size > EVENT_CSV_MAX_BYTES) {
      setCsvErrors(['The CSV file must be 2 MB or smaller.'])
      return
    }
    try {
      const parsed = parseEventCsv(await file.text())
      setCsvEvents(parsed.events)
      setCsvErrors(parsed.errors)
    } catch (fileError) {
      setCsvErrors([fileError.message || 'The CSV file could not be read.'])
    }
  }

  async function handleEventSubmission(event) {
    event.preventDefault()
    const formElement = event.currentTarget
    const formData = new FormData(formElement)
    if (formData.get('company')) {
      formElement.reset()
      setAllDay(false)
      setCsvEvents([])
      setCsvErrors([])
      setCsvFileName('')
      setSubmissionStatus('success')
      setSubmissionMessage('Thank you! Your events were submitted successfully and will appear after review.')
      return
    }
    if (!supabase) {
      setSubmissionStatus('error')
      setSubmissionMessage('The event submission service is not connected yet.')
      return
    }
    if (submissionMode === 'csv' && csvErrors.length > 0) {
      setSubmissionStatus('error')
      setSubmissionMessage('Fix the CSV errors and upload the file again before submitting.')
      return
    }
    if (submissionMode === 'csv' && csvEvents.length === 0) {
      setSubmissionStatus('error')
      setSubmissionMessage('Choose a CSV file containing at least one event.')
      return
    }

    setSubmissionStatus('submitting')
    setSubmissionMessage('')
    try {
      const submitterName = String(formData.get('submitterName') || '').trim()
      const submitterEmail = String(formData.get('submitterEmail') || '').trim()
      if (submissionMode === 'csv') {
        const { error: submissionError } = await supabase.rpc('submit_calendar_events', {
          p_events: csvEvents.map(({ payload }) => ({
            title: payload.title,
            description: payload.description,
            start_at: payload.startAt,
            end_at: payload.endAt,
            all_day: payload.allDay,
            location_name: payload.locationName,
            address: payload.address,
            website_url: payload.websiteUrl,
            category: payload.category,
          })),
          p_submitter_name: submitterName,
          p_submitter_email: submitterEmail,
        })
        if (submissionError) throw submissionError
        const submittedCount = csvEvents.length
        formElement.reset()
        setCsvEvents([])
        setCsvErrors([])
        setCsvFileName('')
        setSubmissionStatus('success')
        setSubmissionMessage(`${submittedCount} event${submittedCount === 1 ? '' : 's'} submitted successfully. They will appear after review and approval.`)
        return
      }

      const startDate = parseEventDate(String(formData.get('startDate') || ''), 'Start date', true)
      const endDate = parseEventDate(String(formData.get('endDate') || ''), 'End date')
      const payload = prepareEventPayload({
        title: String(formData.get('title') || ''),
        category: String(formData.get('category') || ''),
        description: String(formData.get('description') || ''),
        startDate,
        startTime: allDay ? '' : parseEventTime(String(formData.get('startTime') || ''), 'Start time', true),
        endDate,
        endTime: allDay ? '' : parseEventTime(String(formData.get('endTime') || ''), 'End time'),
        allDay,
        locationName: String(formData.get('locationName') || ''),
        address: String(formData.get('address') || ''),
        websiteUrl: String(formData.get('websiteUrl') || ''),
      })
      const { error: submissionError } = await supabase.rpc('submit_calendar_event', {
        p_title: payload.title,
        p_description: payload.description,
        p_start_at: payload.startAt,
        p_end_at: payload.endAt,
        p_all_day: payload.allDay,
        p_location_name: payload.locationName,
        p_address: payload.address,
        p_website_url: payload.websiteUrl,
        p_category: payload.category,
        p_submitter_name: submitterName,
        p_submitter_email: submitterEmail,
      })
      if (submissionError) throw submissionError
      formElement.reset()
      setAllDay(false)
      setSubmissionStatus('success')
      setSubmissionMessage('Thank you! Your event was submitted successfully and will appear after it is reviewed and approved.')
    } catch (submissionError) {
      setSubmissionStatus('error')
      setSubmissionMessage(submissionError.message || 'Your events could not be submitted. Please try again.')
    }
  }

  return (
    <main id="main-content" className="interior-page">
      <PageHero page={page} />
      <section className="section county-calendar-section">
        <div className="container">
          <div className="calendar-page-heading"><div><p className="eyebrow">Upcoming Dates</p><h2>What’s happening in Lee County</h2></div><div className="calendar-page-actions"><a href="#submit-an-event">Submit events <Icon name="arrow" size={17} /></a><a href={sitePath('/admin')}>Administrator sign in <Icon name="arrow" size={17} /></a></div></div>
          {loading && <div className="document-state"><p>Loading calendar…</p></div>}
          {error && <div className="document-state" role="status"><Icon name="calendar" size={28} /><h3>Calendar unavailable</h3><p>{error}</p></div>}
          {!loading && !error && <div className="calendar-filters" aria-label="Calendar filters">
            <div className="calendar-filter-heading"><div><h3>Filter events</h3><p>Choose an event type, date range, or search by name and location.</p></div>{hasActiveFilters && <button type="button" onClick={clearFilters}>Clear all filters</button>}</div>
            <div className="calendar-category-options" role="group" aria-label="Filter by event type">
              <button type="button" aria-pressed={categoryFilter === 'all'} onClick={() => setCategoryFilter('all')}>All events <span>{events.length}</span></button>
              {categoryOptions.map((category) => {
                const count = events.filter((event) => event.category?.trim().toLowerCase() === category.toLowerCase()).length
                return <button type="button" aria-pressed={categoryFilter.toLowerCase() === category.toLowerCase()} onClick={() => setCategoryFilter(category)} key={category}>{category} <span>{count}</span></button>
              })}
            </div>
            <div className="calendar-filter-controls">
              <label className="calendar-search"><span>Search events</span><div><Icon name="search" size={18} /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by event or location" /></div></label>
              <label><span>Date range</span><select value={dateFilter} onChange={(event) => setDateFilter(event.target.value)}><option value="all">Any upcoming date</option><option value="1">Today</option><option value="7">Next 7 days</option><option value="30">Next 30 days</option></select></label>
            </div>
            <p className="calendar-results-summary" aria-live="polite">Showing <strong>{filteredEvents.length}</strong> of {events.length} upcoming event{events.length === 1 ? '' : 's'}</p>
          </div>}
          {!loading && !error && events.length === 0 && <div className="document-state"><Icon name="calendar" size={28} /><h3>No upcoming events</h3><p>New county and community dates will appear here as they are published.</p></div>}
          {!error && events.length > 0 && filteredEvents.length === 0 && <div className="document-state"><Icon name="search" size={28} /><h3>No matching events</h3><p>Try another event type, date range, or search term.</p><button className="calendar-clear-button" type="button" onClick={clearFilters}>Show all events</button></div>}
          {!error && filteredEvents.length > 0 && <div className="calendar-event-list">{filteredEvents.map((event) => {
            const start = new Date(event.start_at)
            return <article className="calendar-event" key={event.id}><div className="event-date"><strong>{new Intl.DateTimeFormat('en-US', { day: '2-digit' }).format(start)}</strong><span>{new Intl.DateTimeFormat('en-US', { month: 'short' }).format(start)}</span></div><div><p>{event.category}{!event.all_day && ` · ${new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(start)}`}</p><h3>{event.title}</h3>{event.location_name && <span>{event.location_name}{event.address ? ` — ${event.address}` : ''}</span>}{event.description && <small>{event.description}</small>}</div></article>
          })}</div>}
        </div>
      </section>
      <section className="section calendar-submit-section" id="submit-an-event">
        <div className="container calendar-submit-layout">
          <div className="calendar-submit-intro">
            <p className="eyebrow">Share What’s Happening</p>
            <h2>Add your events</h2>
            <p>Hosting something in Lee County? Enter one event or upload a CSV spreadsheet with up to {EVENT_CSV_MAX_EVENTS} events. Every submission is reviewed before it appears publicly.</p>
            <div className="calendar-submit-note"><Icon name="calendar" size={27} /><p><strong>Good to know</strong><span>Your name and email stay private and are used only if an administrator has a question about the submission.</span></p></div>
          </div>
          <form className="event-submission-form" onSubmit={handleEventSubmission}>
            <div className="event-submission-modes" role="group" aria-label="Event submission method">
              <button type="button" aria-pressed={submissionMode === 'single'} onClick={() => changeSubmissionMode('single')}>Enter one event</button>
              <button type="button" aria-pressed={submissionMode === 'csv'} onClick={() => changeSubmissionMode('csv')}>Upload CSV</button>
            </div>

            {submissionMode === 'single' && <div className="event-submission-fields">
              <div className="event-field-row">
                <label>Event title<input name="title" type="text" maxLength="120" required /></label>
                <label>Category<select name="category" defaultValue="" required><option value="" disabled>Choose a category…</option>{EVENT_CATEGORIES.map((category) => <option key={category}>{category}</option>)}</select></label>
              </div>
              <label>Description <span>Optional</span><textarea name="description" rows="5" maxLength="4000" placeholder="Tell people what to expect, what to bring, and any cost to attend." /></label>
              <label className="event-all-day"><input name="allDay" type="checkbox" checked={allDay} onChange={(event) => setAllDay(event.target.checked)} /> This is an all-day event</label>
              <div className="event-field-row event-date-fields">
                <label>Start date<input name="startDate" type="date" required /></label>
                {!allDay && <label>Start time<input name="startTime" type="time" required /></label>}
                <label>End date <span>Optional</span><input name="endDate" type="date" /></label>
                {!allDay && <label>End time <span>Optional</span><input name="endTime" type="time" /></label>}
              </div>
              <div className="event-field-row">
                <label>Venue <span>Optional</span><input name="locationName" type="text" maxLength="160" placeholder="Venue or meeting place" /></label>
                <label>Address <span>Optional</span><input name="address" type="text" maxLength="240" autoComplete="street-address" /></label>
              </div>
              <label>Event website <span>Optional</span><input name="websiteUrl" type="url" maxLength="500" inputMode="url" placeholder="https://example.com/event" /></label>
            </div>}

            {submissionMode === 'csv' && <section className="event-csv-upload" aria-labelledby="event-csv-title">
              <div className="event-csv-heading"><div><h3 id="event-csv-title">Upload your event spreadsheet</h3><p>Keep the template headers unchanged. Dates may use YYYY-MM-DD or M/D/YYYY, and times may use 18:30 or 6:30 PM.</p></div><a href={sitePath('/event-upload-template.csv')} download>Download CSV template</a></div>
              <p className="event-csv-columns"><strong>Columns:</strong> {EVENT_CSV_COLUMNS.join(', ')}</p>
              <label className="event-csv-file"><span>Choose CSV file</span><input type="file" accept=".csv,text/csv" onChange={handleCsvFile} /><small>Maximum {EVENT_CSV_MAX_EVENTS} events and 2 MB.</small></label>
              {csvErrors.length > 0 && <div className="event-csv-errors" role="alert"><strong>{csvFileName || 'CSV'} could not be submitted:</strong><ul>{csvErrors.map((csvError) => <li key={csvError}>{csvError}</li>)}</ul></div>}
              {csvEvents.length > 0 && <div className="event-csv-preview">
                <div className="event-csv-preview-heading"><div><strong>{csvFileName}</strong><span>{csvEvents.length} event{csvEvents.length === 1 ? '' : 's'} ready</span></div>{csvErrors.length === 0 && <span>Ready to submit</span>}</div>
                <div className="event-csv-table-wrap"><table><thead><tr><th scope="col">Row</th><th scope="col">Event</th><th scope="col">Schedule</th><th scope="col">Category</th></tr></thead><tbody>{csvEvents.map((csvEvent) => <tr key={csvEvent.csvRow}><td>{csvEvent.csvRow}</td><td><strong>{csvEvent.title}</strong>{csvEvent.locationName && <span>{csvEvent.locationName}</span>}</td><td>{csvEvent.startDate}{csvEvent.allDay ? ' · All day' : ` · ${csvEvent.startTime}`}{csvEvent.endDate && ` – ${csvEvent.endDate}${csvEvent.endTime ? ` · ${csvEvent.endTime}` : ''}`}</td><td>{csvEvent.category}</td></tr>)}</tbody></table></div>
              </div>}
            </section>}

            <fieldset className="event-submitter-contact">
              <legend>Your private contact details</legend>
              <div className="event-field-row">
                <label>Your name<input name="submitterName" type="text" maxLength="140" autoComplete="name" required /></label>
                <label>Your email<input name="submitterEmail" type="email" maxLength="254" autoComplete="email" required /></label>
              </div>
            </fieldset>
            <label className="event-company-field" aria-hidden="true">Company<input name="company" type="text" tabIndex="-1" autoComplete="off" /></label>
            <button className="event-submit-button" type="submit" disabled={submissionStatus === 'submitting' || !supabase || (submissionMode === 'csv' && (csvEvents.length === 0 || csvErrors.length > 0))}>{submissionStatus === 'submitting' ? 'Submitting…' : submissionMode === 'csv' ? `Submit ${csvEvents.length} event${csvEvents.length === 1 ? '' : 's'}` : 'Submit event'}</button>
            {submissionMessage && <p className={`event-submission-message ${submissionStatus}`} role={submissionStatus === 'error' ? 'alert' : 'status'}>{submissionMessage}</p>}
            <p className="event-submission-privacy">By submitting, you confirm that these event details are accurate. Events remain pending until an administrator approves them.</p>
          </form>
        </div>
      </section>
    </main>
  )
}

function AdminPage() {
  const [session, setSession] = useState(undefined)
  const [isAdmin, setIsAdmin] = useState(false)
  const [accessChecked, setAccessChecked] = useState(false)
  const [adminView, setAdminView] = useState('events')
  const [documents, setDocuments] = useState([])
  const [zoningDocuments, setZoningDocuments] = useState([])
  const [employeeFormDocuments, setEmployeeFormDocuments] = useState([])
  const [supervisors, setSupervisors] = useState([])
  const [siteRoles, setSiteRoles] = useState([])
  const [notices, setNotices] = useState([])
  const [meetingDocuments, setMeetingDocuments] = useState([])
  const [adminEvents, setAdminEvents] = useState([])
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [authError, setAuthError] = useState(() => initialAuthRedirect.errorDescription
    ? `The invitation link could not be opened: ${initialAuthRedirect.errorDescription}`
    : '')
  const [showAccountSetup, setShowAccountSetup] = useState(invitationNeedsAccountSetup)
  const [accountPassword, setAccountPassword] = useState('')
  const [accountPasswordConfirmation, setAccountPasswordConfirmation] = useState('')
  const [accountSetupError, setAccountSetupError] = useState('')
  const [accountSetupBusy, setAccountSetupBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [reportDownloads, setReportDownloads] = useState([])
  const [accessibilityReport, setAccessibilityReport] = useState(null)
  const [taggingPath, setTaggingPath] = useState('')
  const [busy, setBusy] = useState(false)
  const [file, setFile] = useState(null)
  const [form, setForm] = useState({ title: '', description: '', category: 'Public Notices', document_date: new Date().toISOString().slice(0, 10), is_published: true })
  const [zoningForm, setZoningForm] = useState(emptyZoningDocumentForm)
  const [zoningFile, setZoningFile] = useState(null)
  const [editingZoningDocument, setEditingZoningDocument] = useState(null)
  const [employeeFormDocumentForm, setEmployeeFormDocumentForm] = useState(emptyEmployeeFormDocumentForm)
  const [employeeFormDocumentFile, setEmployeeFormDocumentFile] = useState(null)
  const [editingEmployeeFormDocument, setEditingEmployeeFormDocument] = useState(null)
  const [supervisorForm, setSupervisorForm] = useState(emptySupervisorForm)
  const [supervisorImage, setSupervisorImage] = useState(null)
  const [editingSupervisor, setEditingSupervisor] = useState(null)
  const [siteRoleForm, setSiteRoleForm] = useState(emptySiteRoleForm)
  const [editingSiteRole, setEditingSiteRole] = useState(null)
  const [noticeForm, setNoticeForm] = useState(emptyNoticeForm)
  const [noticeFile, setNoticeFile] = useState(null)
  const [editingNotice, setEditingNotice] = useState(null)
  const [previewNotice, setPreviewNotice] = useState(null)
  const [meetingForm, setMeetingForm] = useState(emptyMeetingForm)
  const [meetingFile, setMeetingFile] = useState(null)
  const [editingMeeting, setEditingMeeting] = useState(null)
  const [adminMeetingYear, setAdminMeetingYear] = useState(String(new Date().getFullYear()))
  const [eventForm, setEventForm] = useState(emptyAdminEventForm)
  const [editingAdminEvent, setEditingAdminEvent] = useState(null)
  const [adminEventStatus, setAdminEventStatus] = useState('pending')
  const [adminEventSearch, setAdminEventSearch] = useState('')

  useEffect(() => {
    if (!supabase) return undefined

    supabase.auth.getSession().then(({ data }) => {
      setAccessChecked(false)
      setSession(data.session)
    })
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setAccessChecked(false)
      setIsAdmin(false)
      setSession(nextSession)
    })
    return () => listener.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (!previewNotice) return undefined
    const closeOnEscape = (event) => { if (event.key === 'Escape') setPreviewNotice(null) }
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [previewNotice])

  useEffect(() => {
    if (!showAccountSetup) return undefined
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previousOverflow }
  }, [showAccountSetup])

  useEffect(() => {
    let active = true
    if (!supabase || !session?.user) return undefined

    supabase.from('calendar_admins').select('user_id').eq('user_id', session.user.id).maybeSingle().then(({ data, error }) => {
      if (!active) return
      const approved = Boolean(data && !error)
      setIsAdmin(approved)
      setAccessChecked(true)
      if (approved) {
        Promise.all([
          supabase.from('county_documents').select('*').order('document_date', { ascending: false }).order('created_at', { ascending: false }),
          supabase.from('zoning_documents').select('*').order('display_order', { ascending: true }),
          supabase.from('employee_form_documents').select('*').order('display_order', { ascending: true }),
          supabase.from('board_supervisors').select('*').order('district', { ascending: true }),
          supabase.from('site_roles').select('*').order('display_order', { ascending: true }),
          supabase.from('public_notices').select('*').order('updated_at', { ascending: false }),
          supabase.from('meeting_documents').select('*').order('meeting_date', { ascending: false }).order('document_type', { ascending: true }),
          supabase.from('events').select('*,event_submission_contacts(contact_name,contact_email,created_at)').order('created_at', { ascending: false }),
        ]).then(async ([documentResult, zoningResult, employeeFormResult, supervisorResult, siteRoleResult, noticeResult, meetingResult, eventResult]) => {
          if (!active) return
          if (documentResult.error) setMessage(`Could not load documents: ${documentResult.error.message}`)
          else setDocuments(documentResult.data || [])
          if (zoningResult.error) setMessage('Zoning PDFs are not configured yet. Run the zoning_documents.sql setup script in Supabase.')
          else setZoningDocuments(zoningResult.data || [])
          if (employeeFormResult.error) setMessage('Department PDFs are not configured yet. Run the employee_form_documents.sql setup script in Supabase.')
          else setEmployeeFormDocuments(employeeFormResult.data || [])
          if (supervisorResult.error) setMessage('Board members are not configured yet. Run the board_supervisors.sql setup script in Supabase.')
          else setSupervisors(await withSupervisorImageUrls(supervisorResult.data || []))
          if (siteRoleResult.error) setMessage('Staff roles are not configured yet. Run the site_roles.sql setup script in Supabase.')
          else setSiteRoles(mergeSiteRoles(siteRoleResult.data || []))
          if (noticeResult.error) setMessage('Public notices are not configured yet. Run the public_notices.sql setup script in Supabase.')
          else setNotices(noticeResult.data || [])
          if (meetingResult.error) setMessage('Meeting records are not configured yet. Run the meeting_documents.sql setup script in Supabase.')
          else setMeetingDocuments(meetingResult.data || [])
          if (eventResult.error) setMessage(`Could not load events: ${eventResult.error.message}`)
          else setAdminEvents(eventResult.data || [])
        })
      }
    })
    return () => { active = false }
  }, [session])

  async function loadAdminDocuments() {
    const { data, error } = await supabase.from('county_documents').select('*').order('document_date', { ascending: false }).order('created_at', { ascending: false })
    if (error) setMessage(`Could not load documents: ${error.message}`)
    else setDocuments(data || [])
  }

  async function loadAdminZoningDocuments() {
    const { data, error } = await supabase.from('zoning_documents').select('*').order('display_order', { ascending: true })
    if (error) setMessage(`Could not load zoning PDFs: ${error.message}`)
    else setZoningDocuments(data || [])
  }

  async function loadAdminEmployeeFormDocuments() {
    const { data, error } = await supabase.from('employee_form_documents').select('*').order('display_order', { ascending: true })
    if (error) setMessage(`Could not load department PDFs: ${error.message}`)
    else setEmployeeFormDocuments(data || [])
  }

  async function loadAdminSupervisors() {
    const { data, error } = await supabase.from('board_supervisors').select('*').order('district', { ascending: true })
    if (error) setMessage(`Could not load Board members: ${error.message}`)
    else setSupervisors(await withSupervisorImageUrls(data || []))
  }

  async function loadAdminSiteRoles() {
    const { data, error } = await supabase.from('site_roles').select('*').order('display_order', { ascending: true })
    if (error) setMessage(`Could not load staff roles: ${error.message}`)
    else setSiteRoles(mergeSiteRoles(data || []))
  }

  async function loadAdminNotices() {
    const { data, error } = await supabase.from('public_notices').select('*').order('updated_at', { ascending: false })
    if (error) setMessage(`Could not load notices: ${error.message}`)
    else setNotices(data || [])
  }

  async function loadAdminMeetingDocuments() {
    const { data, error } = await supabase.from('meeting_documents').select('*').order('meeting_date', { ascending: false }).order('document_type', { ascending: true })
    if (error) setMessage(`Could not load meeting records: ${error.message}`)
    else setMeetingDocuments(data || [])
  }

  async function loadAdminEvents() {
    const { data, error } = await supabase.from('events').select('*,event_submission_contacts(contact_name,contact_email,created_at)').order('created_at', { ascending: false })
    if (error) setMessage(`Could not load events: ${error.message}`)
    else setAdminEvents(data || [])
  }

  const access = !isSupabaseConfigured
    ? 'unconfigured'
    : session === undefined
      ? 'loading'
      : !session
        ? 'signed-out'
        : !accessChecked
          ? 'loading'
          : isAdmin
            ? 'admin'
            : 'denied'

  async function handleSignIn(event) {
    event.preventDefault()
    setBusy(true)
    setAuthError('')
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (error) setAuthError('The email or password was not accepted.')
    setBusy(false)
  }

  async function handleAccountSetup(event) {
    event.preventDefault()
    setAccountSetupError('')

    if (!session?.user) {
      setAccountSetupError('This invitation could not be verified. Ask a current administrator to send a new invitation.')
      return
    }
    if (accountPassword.length < 8) {
      setAccountSetupError('Use at least 8 characters for your password.')
      return
    }
    if (accountPassword !== accountPasswordConfirmation) {
      setAccountSetupError('The passwords do not match.')
      return
    }

    setAccountSetupBusy(true)
    const { error } = await supabase.auth.updateUser({ password: accountPassword })
    if (error) {
      setAccountSetupError(error.message || 'Your password could not be saved. Please try again.')
      setAccountSetupBusy(false)
      return
    }

    setAccountPassword('')
    setAccountPasswordConfirmation('')
    setMessage('Your administrator account is ready.')
    clearInvitationAccountSetup()
    setShowAccountSetup(false)
    setAccountSetupBusy(false)
  }

  async function cancelAccountSetup() {
    clearInvitationAccountSetup()
    setShowAccountSetup(false)
    if (session) await supabase.auth.signOut()
  }

  async function handleUpload(event) {
    event.preventDefault()
    const uploadForm = event.currentTarget
    if (!file) {
      setMessage('Choose a document to upload.')
      return
    }
    if (file.size > 25 * 1024 * 1024) {
      setMessage('Files must be 25 MB or smaller.')
      return
    }

    setBusy(true)
    setMessage('')
    const safeName = file.name.normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
    const folder = form.category.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    const storagePath = `${folder}/${new Date().getFullYear()}/${crypto.randomUUID()}-${safeName}`
    const mimeType = getDocumentMimeType(file)
    if (!mimeType) {
      setMessage('This file type is not supported.')
      setBusy(false)
      return
    }
    const { error: uploadError } = await supabase.storage.from(DOCUMENT_BUCKET).upload(storagePath, file, { contentType: mimeType, upsert: false })

    if (uploadError) {
      setMessage(`Upload failed: ${uploadError.message}`)
      setBusy(false)
      return
    }

    const { error: insertError } = await supabase.from('county_documents').insert({
      title: form.title.trim(),
      description: form.description.trim() || null,
      category: form.category,
      document_date: form.document_date,
      file_name: file.name,
      storage_path: storagePath,
      mime_type: mimeType,
      file_size: file.size,
      is_published: form.is_published,
      uploaded_by: session.user.id,
    })

    if (insertError) {
      await supabase.storage.from(DOCUMENT_BUCKET).remove([storagePath])
      setMessage(`The file uploaded, but its record could not be saved: ${insertError.message}`)
      setBusy(false)
      return
    }

    setForm({ title: '', description: '', category: form.category, document_date: new Date().toISOString().slice(0, 10), is_published: true })
    setFile(null)
    uploadForm.reset()
    setMessage('Document uploaded successfully.')
    await loadAdminDocuments()
    setBusy(false)
  }

  function resetNoticeEditor() {
    setNoticeForm(emptyNoticeForm())
    setNoticeFile(null)
    setEditingNotice(null)
  }

  function editNotice(item) {
    setEditingNotice(item)
    setNoticeFile(null)
    setNoticeForm({
      title: item.title || '',
      notice_type: item.notice_type || 'Public notice',
      posted_at: item.posted_at || new Date().toISOString().slice(0, 10),
      summary: item.summary || '',
      body: item.body || '',
      deadline_at: toDateTimeLocal(item.deadline_at),
      expires_at: item.expires_at || '',
      contact_name: item.contact_name || '',
      contact_phone: item.contact_phone || '',
      submission_address: item.submission_address || '',
      action_url: item.action_url || '',
      action_label: item.action_label || '',
      is_featured: Boolean(item.is_featured),
      status: item.status || 'draft',
    })
    setTimeout(() => document.querySelector('.notice-editor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0)
  }

  async function handleNoticeSubmit(event) {
    event.preventDefault()
    const noticeEditor = event.currentTarget
    if (noticeFile && (noticeFile.size > 25 * 1024 * 1024 || getDocumentMimeType(noticeFile) !== 'application/pdf')) {
      setMessage('Notice attachments must be PDF files no larger than 25 MB.')
      return
    }

    setBusy(true)
    setMessage('')
    let newStoragePath = ''
    let attachmentFields = editingNotice ? {
      attachment_name: editingNotice.attachment_name,
      attachment_path: editingNotice.attachment_path,
      attachment_mime_type: editingNotice.attachment_mime_type,
      attachment_size: editingNotice.attachment_size,
    } : {
      attachment_name: null,
      attachment_path: null,
      attachment_mime_type: null,
      attachment_size: null,
    }

    if (noticeFile) {
      const safeName = noticeFile.name.normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
      newStoragePath = `public-notices/${new Date().getFullYear()}/${crypto.randomUUID()}-${safeName}`
      const { error: uploadError } = await supabase.storage.from(DOCUMENT_BUCKET).upload(newStoragePath, noticeFile, { contentType: 'application/pdf', upsert: false })
      if (uploadError) {
        setMessage(`PDF upload failed: ${uploadError.message}`)
        setBusy(false)
        return
      }
      attachmentFields = {
        attachment_name: noticeFile.name,
        attachment_path: newStoragePath,
        attachment_mime_type: 'application/pdf',
        attachment_size: noticeFile.size,
      }
    }

    const payload = {
      title: noticeForm.title.trim(),
      notice_type: noticeForm.notice_type,
      posted_at: noticeForm.posted_at,
      summary: noticeForm.summary.trim(),
      body: noticeForm.body.trim() || null,
      deadline_at: noticeForm.deadline_at || null,
      expires_at: noticeForm.expires_at || null,
      contact_name: noticeForm.contact_name.trim() || null,
      contact_phone: noticeForm.contact_phone.trim() || null,
      submission_address: noticeForm.submission_address.trim() || null,
      action_url: noticeForm.action_url.trim() || null,
      action_label: noticeForm.action_label.trim() || null,
      is_featured: noticeForm.is_featured,
      status: noticeForm.status,
      published_at: noticeForm.status === 'published' ? (editingNotice?.published_at || new Date().toISOString()) : editingNotice?.published_at || null,
      updated_by: session.user.id,
      ...attachmentFields,
    }

    const result = editingNotice
      ? await supabase.from('public_notices').update(payload).eq('id', editingNotice.id)
      : await supabase.from('public_notices').insert({ ...payload, slug: slugify(noticeForm.title), created_by: session.user.id })

    if (result.error) {
      if (newStoragePath) await supabase.storage.from(DOCUMENT_BUCKET).remove([newStoragePath])
      setMessage(`Could not save the notice: ${result.error.message}`)
      setBusy(false)
      return
    }

    if (newStoragePath && editingNotice?.attachment_path) await supabase.storage.from(DOCUMENT_BUCKET).remove(documentStorageFiles(editingNotice.attachment_path))
    setMessage(editingNotice ? 'Notice updated successfully.' : 'Notice created successfully.')
    resetNoticeEditor()
    noticeEditor.reset()
    await loadAdminNotices()
    setBusy(false)
  }

  async function setNoticeStatus(item, status) {
    setMessage('')
    const changes = { status, updated_by: session.user.id }
    if (status === 'published' && !item.published_at) changes.published_at = new Date().toISOString()
    const { error } = await supabase.from('public_notices').update(changes).eq('id', item.id)
    if (error) setMessage(`Could not update the notice: ${error.message}`)
    else {
      setMessage(status === 'archived' ? 'Notice archived.' : status === 'published' ? 'Notice published.' : 'Notice moved to drafts.')
      await loadAdminNotices()
    }
  }

  async function deletePublicNotice(item) {
    if (!window.confirm(`Delete “${item.title}”? This permanently removes the notice${item.attachment_path ? ' and its PDF' : ''}.`)) return
    setMessage('')
    const { error } = await supabase.from('public_notices').delete().eq('id', item.id)
    if (error) {
      setMessage(`Could not delete the notice: ${error.message}`)
      return
    }
    if (item.attachment_path) await supabase.storage.from(DOCUMENT_BUCKET).remove(documentStorageFiles(item.attachment_path))
    if (editingNotice?.id === item.id) resetNoticeEditor()
    setMessage('Notice deleted.')
    await loadAdminNotices()
  }

  function resetMeetingEditor() {
    setMeetingForm(emptyMeetingForm())
    setMeetingFile(null)
    setEditingMeeting(null)
  }

  function editMeetingDocument(item) {
    setEditingMeeting(item)
    setMeetingFile(null)
    setMeetingForm({
      title: item.title || '',
      meeting_date: item.meeting_date,
      meeting_type: item.meeting_type || 'Regular Meeting',
      document_type: item.document_type || 'Agenda',
      is_published: Boolean(item.is_published),
    })
    setTimeout(() => document.querySelector('.meeting-editor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0)
  }

  async function handleMeetingSubmit(event) {
    event.preventDefault()
    const meetingEditor = event.currentTarget
    if (!editingMeeting && !meetingFile) {
      setMessage('Choose a PDF agenda or minutes file.')
      return
    }
    if (meetingFile && (meetingFile.size > 25 * 1024 * 1024 || getDocumentMimeType(meetingFile) !== 'application/pdf')) {
      setMessage('Meeting records must be PDF files no larger than 25 MB.')
      return
    }

    setBusy(true)
    setMessage('')
    let newStoragePath = ''
    let fileFields = editingMeeting ? {
      file_name: editingMeeting.file_name,
      storage_path: editingMeeting.storage_path,
      mime_type: editingMeeting.mime_type,
      file_size: editingMeeting.file_size,
    } : { file_name: null, storage_path: null, mime_type: null, file_size: null }

    if (meetingFile) {
      const safeName = meetingFile.name.normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
      newStoragePath = `meeting-records/${meetingForm.meeting_date.slice(0, 4)}/${crypto.randomUUID()}-${safeName}`
      const { error: uploadError } = await supabase.storage.from(DOCUMENT_BUCKET).upload(newStoragePath, meetingFile, { contentType: 'application/pdf', upsert: false })
      if (uploadError) {
        setMessage(`PDF upload failed: ${uploadError.message}`)
        setBusy(false)
        return
      }
      fileFields = { file_name: meetingFile.name, storage_path: newStoragePath, mime_type: 'application/pdf', file_size: meetingFile.size }
    }

    const payload = {
      title: meetingForm.title.trim() || `${formatDocumentDate(meetingForm.meeting_date)} ${meetingForm.meeting_type}`,
      meeting_date: meetingForm.meeting_date,
      meeting_type: meetingForm.meeting_type,
      document_type: meetingForm.document_type,
      is_published: meetingForm.is_published,
      uploaded_by: session.user.id,
      ...fileFields,
    }
    const result = editingMeeting
      ? await supabase.from('meeting_documents').update(payload).eq('id', editingMeeting.id)
      : await supabase.from('meeting_documents').insert(payload)

    if (result.error) {
      if (newStoragePath) await supabase.storage.from(DOCUMENT_BUCKET).remove([newStoragePath])
      setMessage(`Could not save the meeting record: ${result.error.message}`)
      setBusy(false)
      return
    }

    if (newStoragePath && editingMeeting?.storage_path) await supabase.storage.from(DOCUMENT_BUCKET).remove(documentStorageFiles(editingMeeting.storage_path))
    setMessage(editingMeeting ? 'Meeting record updated.' : 'Meeting record uploaded.')
    resetMeetingEditor()
    meetingEditor.reset()
    await loadAdminMeetingDocuments()
    setBusy(false)
  }

  async function toggleMeetingPublished(item) {
    setMessage('')
    const { error } = await supabase.from('meeting_documents').update({ is_published: !item.is_published, uploaded_by: session.user.id }).eq('id', item.id)
    if (error) setMessage(`Could not update the meeting record: ${error.message}`)
    else {
      setMessage(item.is_published ? 'Meeting record unpublished.' : 'Meeting record published.')
      await loadAdminMeetingDocuments()
    }
  }

  async function deleteMeetingDocument(item) {
    if (!window.confirm(`Delete “${item.title}” ${item.document_type.toLowerCase()}? This cannot be undone.`)) return
    setMessage('')
    const { error } = await supabase.from('meeting_documents').delete().eq('id', item.id)
    if (error) {
      setMessage(`Could not delete the meeting record: ${error.message}`)
      return
    }
    if (item.storage_path) await supabase.storage.from(DOCUMENT_BUCKET).remove(documentStorageFiles(item.storage_path))
    if (editingMeeting?.id === item.id) resetMeetingEditor()
    setMessage('Meeting record deleted.')
    await loadAdminMeetingDocuments()
  }

  function resetAdminEventEditor() {
    setEditingAdminEvent(null)
    setEventForm(emptyAdminEventForm())
  }

  function editAdminEvent(item) {
    setEditingAdminEvent(item)
    setEventForm(adminEventFormFromRecord(item))
    setMessage('')
    setTimeout(() => document.querySelector('.event-editor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0)
  }

  async function handleAdminEventSubmit(event) {
    event.preventDefault()
    if (!editingAdminEvent) return

    let eventDetails
    try {
      eventDetails = prepareEventPayload(eventForm)
    } catch (formError) {
      setMessage(formError.message)
      return
    }

    setBusy(true)
    setMessage('')
    const payload = {
      title: eventDetails.title,
      description: eventDetails.description,
      start_at: eventDetails.startAt,
      end_at: eventDetails.endAt,
      all_day: eventDetails.allDay,
      location_name: eventDetails.locationName,
      address: eventDetails.address,
      website_url: eventDetails.websiteUrl,
      category: eventDetails.category,
      status: eventForm.status,
      is_published: eventForm.status === 'approved' && eventForm.isPublished,
    }
    const { error } = await supabase.from('events').update(payload).eq('id', editingAdminEvent.id)
    if (error) setMessage(`Could not save the event: ${error.message}`)
    else {
      setMessage(eventForm.status === 'approved' && eventForm.isPublished ? 'Event updated and published.' : 'Event updated successfully.')
      resetAdminEventEditor()
      await loadAdminEvents()
    }
    setBusy(false)
  }

  async function reviewAdminEvent(item, status) {
    setBusy(true)
    setMessage('')
    const approved = status === 'approved'
    const { error } = await supabase.from('events').update({
      status,
      is_published: approved,
    }).eq('id', item.id)
    if (error) setMessage(`Could not ${approved ? 'approve' : 'reject'} the event: ${error.message}`)
    else {
      if (editingAdminEvent?.id === item.id) resetAdminEventEditor()
      setMessage(approved ? 'Event approved and published.' : 'Event rejected and removed from the public calendar.')
      await loadAdminEvents()
    }
    setBusy(false)
  }

  async function invokeAdobeAutoTag(body) {
    const { data, error } = await supabase.functions.invoke('adobe-autotag', { body })
    if (error) {
      let functionMessage = ''
      try {
        const responseBody = await error.context?.clone?.().json()
        const details = responseBody?.details
        const nestedDetails = details?.error && typeof details.error === 'object' ? details.error : null
        const detailCode = nestedDetails?.code || details?.code || details?.error_code || details?.type || ''
        const detailText = nestedDetails?.message || details?.message || details?.error_description || (typeof details?.error === 'string' ? details.error : '')
        const detailMessage = [detailCode, detailText].filter(Boolean).filter((value, index, values) => values.indexOf(value) === index).join(': ')
        functionMessage = [responseBody?.error, detailMessage].filter(Boolean).filter((value, index, values) => values.indexOf(value) === index).join(' — ')
      } catch {
        // Use the Supabase client error when the function response has no JSON body.
      }
      throw new Error(functionMessage || error.message || 'The Adobe Auto-Tag function could not be reached.')
    }
    if (data?.error) throw new Error(data.error)
    return data
  }

  async function autoRepairZoningDocument(item) {
    if (item.storage_path) {
      await autoRepairPdf(item.storage_path, item.title, loadAdminZoningDocuments)
      return
    }
    if (!item.external_url) {
      setMessage('Add an external PDF link or upload a PDF before running Auto-repair.')
      return
    }
    if (!window.confirm(`Import “${item.title}” into county storage and auto-repair it with Adobe? A private backup will be saved before the repaired PDF replaces the imported copy for review.`)) return

    const importMarker = `zoning-import:${item.document_key}`
    setTaggingPath(importMarker)
    setReportDownloads([])
    setAccessibilityReport(null)
    setMessage(`Importing “${item.title}” into county storage…`)
    try {
      const imported = await invokeAdobeAutoTag({
        action: 'import-external-zoning',
        documentKey: item.document_key,
      })
      if (!imported?.storagePath) throw new Error('The imported PDF did not return a storage path.')
      await loadAdminZoningDocuments()
      await autoRepairPdf(imported.storagePath, item.title, loadAdminZoningDocuments, true)
    } catch (error) {
      setTaggingPath('')
      setMessage(`Auto-repair failed: ${error instanceof Error ? error.message : 'The zoning PDF could not be imported.'}`)
    }
  }

  async function autoRepairPdf(storagePath, title, reloadDocuments, skipConfirmation = false) {
    if (!skipConfirmation && !window.confirm(`Auto-repair “${title}” with Adobe? A private backup will be saved first, then the repaired PDF will replace the current stored file for review.`)) return

    setTaggingPath(storagePath)
    setReportDownloads([])
    setAccessibilityReport(null)
    setMessage(`Saving a private backup and sending “${title}” to Adobe Auto-Tag…`)

    try {
      const job = await invokeAdobeAutoTag({
        action: 'start',
        sourcePath: storagePath,
        documentTitle: title,
        language: 'en-US',
        generateReport: true,
      })
      let waitedSeconds = 0
      let result = job

      while (result.status !== 'done') {
        if (waitedSeconds >= 10 * 60) throw new Error('Adobe is still processing this PDF. Try Auto-repair again in a few minutes.')
        const waitSeconds = Math.min(Math.max(1, Math.min(Number(result.retryAfter) || 3, 15)), 10 * 60 - waitedSeconds)
        waitedSeconds += waitSeconds
        setMessage(`Adobe is repairing the structure of “${title}”…`)
        await new Promise((resolve) => window.setTimeout(resolve, waitSeconds * 1000))
        result = await invokeAdobeAutoTag({
          action: 'status',
          pollingUrl: job.pollingUrl,
          outputPath: job.outputPath,
          originalPath: job.originalPath,
          documentTitle: job.documentTitle,
          language: job.language,
          reportPath: job.reportPath,
          generateReport: job.generateReport,
        })
      }

      await reloadDocuments()
      const downloads = result.reportSignedUrl
        ? [{ url: result.reportSignedUrl, label: 'Download tagging report (XLSX)' }]
        : []

      try {
        setMessage(`“${title}” is tagged. Adobe is now running the automated accessibility checks…`)
        const checkerJob = await invokeAdobeAutoTag({
          action: 'checker-start',
          sourcePath: result.outputPath,
        })
        let checkerResult = checkerJob
        waitedSeconds = 0

        while (checkerResult.status !== 'done') {
          if (waitedSeconds >= 10 * 60) throw new Error('Adobe is still checking this PDF. Run Auto-repair again in a few minutes.')
          const waitSeconds = Math.min(Math.max(1, Math.min(Number(checkerResult.retryAfter) || 3, 15)), 10 * 60 - waitedSeconds)
          waitedSeconds += waitSeconds
          await new Promise((resolve) => window.setTimeout(resolve, waitSeconds * 1000))
          checkerResult = await invokeAdobeAutoTag({
            action: 'checker-status',
            pollingUrl: checkerJob.pollingUrl,
            sourcePath: checkerJob.sourcePath,
            reportPath: checkerJob.reportPath,
          })
        }

        const summary = checkerResult.summary || {}
        const failed = Number(summary.failed) || 0
        const passed = Number(summary.passed) || 0
        const manual = Number(summary.needsManualCheck) || 0
        const completedMessage = failed > 0
          ? `“${title}” was auto-repaired. Review the changes: ${failed} item${failed === 1 ? '' : 's'} still need correction; ${passed} passed and ${manual} need manual review.`
          : `“${title}” was auto-repaired. Review the changes: all ${passed} automated checks passed; ${manual} item${manual === 1 ? '' : 's'} still need manual review.`
        if (checkerResult.reportSignedUrl) downloads.push({ url: checkerResult.reportSignedUrl, label: 'Download accessibility check (JSON)' })
        setMessage(completedMessage)
        setReportDownloads(downloads.map((download) => ({ ...download, message: completedMessage })))
        setAccessibilityReport({
          title,
          summary,
          sections: Array.isArray(checkerResult.sections) ? checkerResult.sections : [],
          repair: {
            originalPath: result.originalPath,
            outputPath: result.outputPath,
            originalSignedUrl: result.originalSignedUrl,
            repairedSignedUrl: result.repairedSignedUrl,
            automaticRepairs: Array.isArray(result.automaticRepairs) ? result.automaticRepairs : [],
          },
          message: completedMessage,
        })
      } catch (checkerError) {
        const completedMessage = `“${title}” was auto-repaired, but its automated accessibility check failed. Review the repaired file or restore the backup: ${checkerError instanceof Error ? checkerError.message : 'Unexpected error.'}`
        setMessage(completedMessage)
        setReportDownloads(downloads.map((download) => ({ ...download, message: completedMessage })))
        setAccessibilityReport({
          title,
          summary: {},
          sections: [],
          repair: {
            originalPath: result.originalPath,
            outputPath: result.outputPath,
            originalSignedUrl: result.originalSignedUrl,
            repairedSignedUrl: result.repairedSignedUrl,
            automaticRepairs: Array.isArray(result.automaticRepairs) ? result.automaticRepairs : [],
          },
          message: completedMessage,
        })
      }
    } catch (error) {
      setMessage(`Auto-repair failed: ${error instanceof Error ? error.message : 'Unexpected error.'}`)
    } finally {
      setTaggingPath('')
    }
  }

  async function restoreAutoRepairOriginal() {
    const repair = accessibilityReport?.repair
    if (!repair?.originalPath || !repair?.outputPath) return
    if (!window.confirm(`Restore the original PDF for “${accessibilityReport.title}”? This will replace the repaired website copy.`)) return

    setTaggingPath(repair.outputPath)
    setMessage(`Restoring the original PDF for “${accessibilityReport.title}”…`)
    try {
      await invokeAdobeAutoTag({
        action: 'restore-backup',
        backupPath: repair.originalPath,
        outputPath: repair.outputPath,
      })
      await Promise.all([loadAdminNotices(), loadAdminMeetingDocuments(), loadAdminDocuments(), loadAdminZoningDocuments(), loadAdminEmployeeFormDocuments()])
      setReportDownloads([])
      setAccessibilityReport(null)
      setMessage(`The original PDF for “${accessibilityReport.title}” has been restored.`)
    } catch (error) {
      const failedMessage = `The original PDF could not be restored: ${error instanceof Error ? error.message : 'Unexpected error.'}`
      setMessage(failedMessage)
      setAccessibilityReport((current) => current ? { ...current, message: failedMessage } : current)
    } finally {
      setTaggingPath('')
    }
  }

  function resetZoningDocumentEditor() {
    setEditingZoningDocument(null)
    setZoningForm(emptyZoningDocumentForm())
    setZoningFile(null)
  }

  function editZoningDocument(item) {
    setEditingZoningDocument(item)
    setZoningFile(null)
    setZoningForm({
      title: item.title || '',
      description: item.description || '',
      external_url: item.external_url || '',
      is_published: Boolean(item.is_published),
    })
    setTimeout(() => document.querySelector('.zoning-document-editor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0)
  }

  async function handleZoningDocumentSubmit(event) {
    event.preventDefault()
    if (!editingZoningDocument) return
    if (zoningFile && (zoningFile.size > ZONING_PDF_MAX_BYTES || getDocumentMimeType(zoningFile) !== 'application/pdf')) {
      setMessage(`Zoning documents must be PDF files no larger than ${ZONING_PDF_MAX_MB} MB.`)
      return
    }
    if (!zoningFile && !editingZoningDocument.storage_path && !zoningForm.external_url.trim()) {
      setMessage('Provide an external PDF link or upload a replacement PDF.')
      return
    }

    setBusy(true)
    setMessage('')
    let newStoragePath = ''
    let fileFields = {
      storage_path: editingZoningDocument.storage_path,
      file_name: editingZoningDocument.file_name,
      mime_type: editingZoningDocument.mime_type,
      file_size: editingZoningDocument.file_size,
    }

    if (zoningFile) {
      const safeName = zoningFile.name.normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
      newStoragePath = `zoning/${editingZoningDocument.document_key}/${crypto.randomUUID()}-${safeName}`
      const { error: uploadError } = await supabase.storage.from(DOCUMENT_BUCKET).upload(newStoragePath, zoningFile, { contentType: 'application/pdf', upsert: false })
      if (uploadError) {
        setMessage(`PDF upload failed: ${uploadError.message}`)
        setBusy(false)
        return
      }
      fileFields = {
        storage_path: newStoragePath,
        file_name: zoningFile.name,
        mime_type: 'application/pdf',
        file_size: zoningFile.size,
      }
    }

    const { error } = await supabase.from('zoning_documents').update({
      title: zoningForm.title.trim(),
      description: zoningForm.description.trim() || null,
      external_url: zoningForm.external_url.trim() || null,
      is_published: zoningForm.is_published,
      updated_by: session.user.id,
      ...fileFields,
    }).eq('document_key', editingZoningDocument.document_key)

    if (error) {
      if (newStoragePath) await supabase.storage.from(DOCUMENT_BUCKET).remove([newStoragePath])
      setMessage(`Could not update the zoning PDF: ${error.message}`)
      setBusy(false)
      return
    }

    if (newStoragePath && editingZoningDocument.storage_path) {
      await supabase.storage.from(DOCUMENT_BUCKET).remove(documentStorageFiles(editingZoningDocument.storage_path))
    }
    setMessage('Zoning PDF updated successfully.')
    resetZoningDocumentEditor()
    await loadAdminZoningDocuments()
    setBusy(false)
  }

  function resetEmployeeFormDocumentEditor() {
    setEditingEmployeeFormDocument(null)
    setEmployeeFormDocumentForm(emptyEmployeeFormDocumentForm())
    setEmployeeFormDocumentFile(null)
  }

  function editEmployeeFormDocument(item) {
    setEditingEmployeeFormDocument(item)
    setEmployeeFormDocumentFile(null)
    setEmployeeFormDocumentForm({
      title: item.title || '',
      description: item.description || '',
      external_url: item.external_url || '',
      is_published: Boolean(item.is_published),
    })
    setTimeout(() => document.querySelector('.employee-form-document-editor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0)
  }

  async function handleEmployeeFormDocumentSubmit(event) {
    event.preventDefault()
    if (!editingEmployeeFormDocument) return
    if (employeeFormDocumentFile && (employeeFormDocumentFile.size > EMPLOYEE_FORM_PDF_MAX_BYTES || getDocumentMimeType(employeeFormDocumentFile) !== 'application/pdf')) {
      setMessage(`Department forms must be PDF files no larger than ${EMPLOYEE_FORM_PDF_MAX_MB} MB.`)
      return
    }
    if (!employeeFormDocumentFile && !editingEmployeeFormDocument.storage_path && !employeeFormDocumentForm.external_url.trim()) {
      setMessage('Provide an external PDF link or upload a replacement PDF.')
      return
    }

    setBusy(true)
    setMessage('')
    let newStoragePath = ''
    let fileFields = {
      storage_path: editingEmployeeFormDocument.storage_path,
      file_name: editingEmployeeFormDocument.file_name,
      mime_type: editingEmployeeFormDocument.mime_type,
      file_size: editingEmployeeFormDocument.file_size,
    }

    if (employeeFormDocumentFile) {
      const safeName = employeeFormDocumentFile.name.normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
      newStoragePath = `department-forms/${editingEmployeeFormDocument.group_key}/${editingEmployeeFormDocument.document_key}/${crypto.randomUUID()}-${safeName}`
      const { error: uploadError } = await supabase.storage.from(DOCUMENT_BUCKET).upload(newStoragePath, employeeFormDocumentFile, { contentType: 'application/pdf', upsert: false })
      if (uploadError) {
        setMessage(`PDF upload failed: ${uploadError.message}`)
        setBusy(false)
        return
      }
      fileFields = {
        storage_path: newStoragePath,
        file_name: employeeFormDocumentFile.name,
        mime_type: 'application/pdf',
        file_size: employeeFormDocumentFile.size,
      }
    }

    const { error } = await supabase.from('employee_form_documents').update({
      title: employeeFormDocumentForm.title.trim(),
      description: employeeFormDocumentForm.description.trim() || null,
      external_url: employeeFormDocumentForm.external_url.trim() || null,
      is_published: employeeFormDocumentForm.is_published,
      updated_by: session.user.id,
      ...fileFields,
    }).eq('document_key', editingEmployeeFormDocument.document_key)

    if (error) {
      if (newStoragePath) await supabase.storage.from(DOCUMENT_BUCKET).remove([newStoragePath])
      setMessage(`Could not update the Employee Form PDF: ${error.message}`)
      setBusy(false)
      return
    }

    if (newStoragePath && editingEmployeeFormDocument.storage_path) {
      await supabase.storage.from(DOCUMENT_BUCKET).remove(documentStorageFiles(editingEmployeeFormDocument.storage_path))
    }
    setMessage('Employee Form PDF updated successfully.')
    resetEmployeeFormDocumentEditor()
    await loadAdminEmployeeFormDocuments()
    setBusy(false)
  }

  function resetSupervisorEditor() {
    setEditingSupervisor(null)
    setSupervisorForm(emptySupervisorForm())
    setSupervisorImage(null)
  }

  function editSupervisor(item) {
    setEditingSupervisor(item)
    setSupervisorImage(null)
    setSupervisorForm({
      name: item.name || '',
      address_line_1: item.address_line_1 || '',
      address_line_2: item.address_line_2 || '',
      phone: item.phone || '',
      image_url: item.image_url || '',
      image_alt: item.image_alt || '',
    })
    setTimeout(() => document.querySelector('.supervisor-editor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0)
  }

  async function handleSupervisorSubmit(event) {
    event.preventDefault()
    if (!editingSupervisor) return

    const imageMimeType = supervisorImage ? getDocumentMimeType(supervisorImage) : ''
    if (supervisorImage && (supervisorImage.size > SUPERVISOR_IMAGE_MAX_BYTES || !['image/jpeg', 'image/png', 'image/webp'].includes(imageMimeType))) {
      setMessage(`Board member images must be JPG, PNG, or WebP files no larger than ${SUPERVISOR_IMAGE_MAX_MB} MB.`)
      return
    }

    setBusy(true)
    setMessage('')
    let newImagePath = ''
    const externalImageUrl = supervisorForm.image_url.trim()
    const imageUrlChanged = externalImageUrl !== (editingSupervisor.image_url || '')
    let imageFields = {
      image_url: editingSupervisor.image_url,
      image_path: editingSupervisor.image_path,
      image_file_name: editingSupervisor.image_file_name,
      image_mime_type: editingSupervisor.image_mime_type,
      image_file_size: editingSupervisor.image_file_size,
    }

    if (supervisorImage) {
      const safeName = supervisorImage.name.normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
      newImagePath = `board-supervisors/district-${editingSupervisor.district}/${crypto.randomUUID()}-${safeName}`
      const { error: uploadError } = await supabase.storage.from(DOCUMENT_BUCKET).upload(newImagePath, supervisorImage, { contentType: imageMimeType, upsert: false })
      if (uploadError) {
        setMessage(`Image upload failed: ${uploadError.message}`)
        setBusy(false)
        return
      }
      imageFields = {
        image_url: null,
        image_path: newImagePath,
        image_file_name: supervisorImage.name,
        image_mime_type: imageMimeType,
        image_file_size: supervisorImage.size,
      }
    } else if (imageUrlChanged) {
      imageFields = {
        image_url: externalImageUrl || null,
        image_path: null,
        image_file_name: null,
        image_mime_type: null,
        image_file_size: null,
      }
    }

    const { error } = await supabase.from('board_supervisors').update({
      name: supervisorForm.name.trim(),
      address_line_1: supervisorForm.address_line_1.trim(),
      address_line_2: supervisorForm.address_line_2.trim(),
      phone: supervisorForm.phone.trim() || null,
      image_alt: supervisorForm.image_alt.trim() || `${supervisorForm.name.trim()}, District ${editingSupervisor.district} supervisor`,
      updated_by: session.user.id,
      ...imageFields,
    }).eq('id', editingSupervisor.id)

    if (error) {
      if (newImagePath) await supabase.storage.from(DOCUMENT_BUCKET).remove([newImagePath])
      setMessage(`Could not update District ${editingSupervisor.district}: ${error.message}`)
      setBusy(false)
      return
    }

    if (editingSupervisor.image_path && (newImagePath || imageUrlChanged)) {
      await supabase.storage.from(DOCUMENT_BUCKET).remove([editingSupervisor.image_path])
    }
    setMessage(`District ${editingSupervisor.district} updated successfully.`)
    resetSupervisorEditor()
    await loadAdminSupervisors()
    setBusy(false)
  }

  function resetSiteRoleEditor() {
    setEditingSiteRole(null)
    setSiteRoleForm(emptySiteRoleForm())
  }

  function editSiteRole(role) {
    setEditingSiteRole(role)
    setSiteRoleForm({
      department: role.department || '',
      role_title: role.role_title || '',
      person_name: role.person_name || '',
      email: role.email || '',
      secondary_email: role.secondary_email || '',
      phone: role.phone || '',
    })
    setTimeout(() => document.querySelector('.site-role-editor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0)
  }

  async function handleSiteRoleSubmit(event) {
    event.preventDefault()
    if (!editingSiteRole) return

    setBusy(true)
    setMessage('')
    const { error } = await supabase.from('site_roles').update({
      department: siteRoleForm.department.trim(),
      role_title: siteRoleForm.role_title.trim(),
      person_name: siteRoleForm.person_name.trim() || null,
      email: siteRoleForm.email.trim() || null,
      secondary_email: siteRoleForm.secondary_email.trim() || null,
      phone: siteRoleForm.phone.trim() || null,
      updated_by: session.user.id,
    }).eq('role_key', editingSiteRole.role_key)

    if (error) {
      setMessage(`Could not update ${editingSiteRole.role_title}: ${error.message}`)
      setBusy(false)
      return
    }

    setMessage(`${siteRoleForm.role_title.trim()} updated throughout the website.`)
    resetSiteRoleEditor()
    await loadAdminSiteRoles()
    setBusy(false)
  }

  async function togglePublished(document) {
    setMessage('')
    const { error } = await supabase.from('county_documents').update({ is_published: !document.is_published }).eq('id', document.id)
    if (error) setMessage(`Could not update the document: ${error.message}`)
    else {
      setMessage(document.is_published ? 'Document unpublished.' : 'Document published.')
      await loadAdminDocuments()
    }
  }

  async function deleteDocument(document) {
    if (!window.confirm(`Delete “${document.title}”? This permanently removes the file.`)) return
    setMessage('')
    const { error: storageError } = await supabase.storage.from(DOCUMENT_BUCKET).remove(documentStorageFiles(document.storage_path))
    if (storageError) {
      setMessage(`Could not remove the file: ${storageError.message}`)
      return
    }
    const { error } = await supabase.from('county_documents').delete().eq('id', document.id)
    if (error) setMessage(`The file was removed, but the document record could not be deleted: ${error.message}`)
    else {
      setMessage('Document deleted.')
      await loadAdminDocuments()
    }
  }

  const adminPage = { navTitle: 'Administration', eyebrow: 'Secure County Administration', title: 'Content Administration', intro: 'Review submitted events and maintain Board members, public notices, meeting records, and county documents from one secure workspace.' }
  const preview = previewNotice === 'form' ? { ...noticeForm, id: 'form-preview' } : previewNotice
  const adminYearMeetingDocuments = meetingDocuments.filter((item) => item.meeting_date?.startsWith(adminMeetingYear))
  const pendingEventCount = adminEvents.filter((item) => item.status === 'pending').length
  const normalizedAdminEventSearch = adminEventSearch.trim().toLowerCase()
  const visibleAdminEvents = adminEvents
    .filter((item) => adminEventStatus === 'all' || item.status === adminEventStatus)
    .filter((item) => !normalizedAdminEventSearch || [item.title, item.description, item.category, item.location_name, item.address]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(normalizedAdminEventSearch))
    .sort((first, second) => {
      const statusOrder = { pending: 0, approved: 1, rejected: 2 }
      const statusDifference = (statusOrder[first.status] ?? 3) - (statusOrder[second.status] ?? 3)
      if (statusDifference) return statusDifference
      return new Date(first.start_at).getTime() - new Date(second.start_at).getTime()
    })

  return (
    <main id="main-content" className="interior-page admin-page">
      <PageHero page={adminPage} />
      <section className="section admin-section">
        <div className="container">
          {access === 'loading' && <div className="admin-auth-card"><p>Checking administrator access…</p></div>}
          {access === 'unconfigured' && <div className="admin-auth-card"><h2>Supabase connection required</h2><p>Add the Lee County Supabase project URL and publishable key to the website environment.</p></div>}
          {access === 'signed-out' && <form className="admin-auth-card" onSubmit={handleSignIn}><p className="eyebrow">Administrator Sign In</p><h2>Welcome back</h2><p>Sign in with an approved Lee County administrator account.</p><label>Email address<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required /></label><label>Password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required /></label>{authError && <p className="admin-message error" role="alert">{authError}</p>}<button type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button></form>}
          {access === 'denied' && <div className="admin-auth-card"><h2>Administrator access required</h2><p>This account is signed in but is not listed as an approved Lee County administrator.</p><button type="button" onClick={() => supabase.auth.signOut()}>Sign out</button></div>}
          {access === 'admin' && <div className="admin-dashboard">
            <div className="admin-toolbar"><div><p className="eyebrow">County Content</p><h2>Manage public content</h2><p>Signed in as {session.user.email}</p></div><button type="button" className="button-quiet" onClick={() => supabase.auth.signOut()}>Sign out</button></div>
            <div className="admin-tabs" role="tablist" aria-label="Content type"><button type="button" role="tab" aria-selected={adminView === 'events'} onClick={() => setAdminView('events')}>Events <span title="Pending approval">{pendingEventCount}</span></button><button type="button" role="tab" aria-selected={adminView === 'notices'} onClick={() => setAdminView('notices')}>Public notices <span>{notices.length}</span></button><button type="button" role="tab" aria-selected={adminView === 'meetings'} onClick={() => setAdminView('meetings')}>Meetings <span>{meetingDocuments.length}</span></button><button type="button" role="tab" aria-selected={adminView === 'zoning'} onClick={() => setAdminView('zoning')}>Zoning PDFs <span>{zoningDocuments.length}</span></button><button type="button" role="tab" aria-selected={adminView === 'employee-forms'} onClick={() => setAdminView('employee-forms')}>Department PDFs <span>{employeeFormDocuments.length}</span></button><button type="button" role="tab" aria-selected={adminView === 'roles'} onClick={() => setAdminView('roles')}>Staff &amp; roles <span>{siteRoles.length}</span></button><button type="button" role="tab" aria-selected={adminView === 'supervisors'} onClick={() => setAdminView('supervisors')}>Board <span>{supervisors.length}</span></button><button type="button" role="tab" aria-selected={adminView === 'documents'} onClick={() => setAdminView('documents')}>Document library <span>{documents.length}</span></button></div>
            {message && <div className="admin-message" role="status"><p>{message}</p>{reportDownloads.some((report) => report.message === message) && <div className="admin-report-links">{reportDownloads.filter((report) => report.message === message).map((report) => <a href={report.url} target="_blank" rel="noreferrer" download key={report.label}>{report.label}</a>)}</div>}</div>}
            {accessibilityReport?.message === message && <AccessibilityRepairResults report={accessibilityReport} onRestore={restoreAutoRepairOriginal} restoring={taggingPath === accessibilityReport.repair?.outputPath} />}

            {adminView === 'events' && <div className="admin-layout event-admin-layout">
              {editingAdminEvent ? <form className="document-upload-form event-editor" onSubmit={handleAdminEventSubmit}>
                <div><p className="eyebrow">Edit Event</p><h3>Review event details</h3><small className="event-editor-note">Times are shown in Eastern Time.</small></div>
                <label>Event title<input type="text" value={eventForm.title} onChange={(event) => setEventForm({ ...eventForm, title: event.target.value })} maxLength="120" required /></label>
                <label>Category<select value={eventForm.category} onChange={(event) => setEventForm({ ...eventForm, category: event.target.value })}>{EVENT_CATEGORIES.map((category) => <option key={category}>{category}</option>)}</select></label>
                <label>Description<textarea value={eventForm.description} onChange={(event) => setEventForm({ ...eventForm, description: event.target.value })} maxLength="4000" rows="5" /></label>
                <label className="publish-check"><input type="checkbox" checked={eventForm.allDay} onChange={(event) => setEventForm({ ...eventForm, allDay: event.target.checked, startTime: event.target.checked ? '' : eventForm.startTime, endTime: event.target.checked ? '' : eventForm.endTime })} /> All-day event</label>
                <div className="admin-field-grid"><label>Start date<input type="date" value={eventForm.startDate} onChange={(event) => setEventForm({ ...eventForm, startDate: event.target.value })} required /></label>{!eventForm.allDay && <label>Start time<input type="time" value={eventForm.startTime} onChange={(event) => setEventForm({ ...eventForm, startTime: event.target.value })} required /></label>}</div>
                <div className="admin-field-grid"><label>End date <span className="optional-label">Optional</span><input type="date" value={eventForm.endDate} onChange={(event) => setEventForm({ ...eventForm, endDate: event.target.value })} /></label>{!eventForm.allDay && <label>End time <span className="optional-label">Optional</span><input type="time" value={eventForm.endTime} onChange={(event) => setEventForm({ ...eventForm, endTime: event.target.value })} /></label>}</div>
                <div className="admin-field-grid"><label>Venue<input type="text" value={eventForm.locationName} onChange={(event) => setEventForm({ ...eventForm, locationName: event.target.value })} maxLength="160" /></label><label>Address<input type="text" value={eventForm.address} onChange={(event) => setEventForm({ ...eventForm, address: event.target.value })} maxLength="240" /></label></div>
                <label>Event website<input type="url" value={eventForm.websiteUrl} onChange={(event) => setEventForm({ ...eventForm, websiteUrl: event.target.value })} maxLength="500" placeholder="https://" /></label>
                <div className="admin-field-grid"><label>Review status<select value={eventForm.status} onChange={(event) => setEventForm({ ...eventForm, status: event.target.value, isPublished: event.target.value === 'approved' })}><option value="pending">Pending</option><option value="approved">Approved</option><option value="rejected">Rejected</option></select></label><label className="publish-check"><input type="checkbox" checked={eventForm.isPublished} disabled={eventForm.status !== 'approved'} onChange={(event) => setEventForm({ ...eventForm, isPublished: event.target.checked })} /> Show on public calendar</label></div>
                <div className="notice-form-actions"><button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save event'}</button><button type="button" className="button-secondary" onClick={resetAdminEventEditor}>Cancel edit</button></div>
              </form> : <div className="document-upload-form event-editor-empty"><span className="event-editor-icon"><Icon name="calendar" size={28} /></span><p className="eyebrow">Event Review</p><h3>Select an event to edit</h3><p>Choose Edit beside a submission to correct its title, schedule, location, category, description, or publication status.</p></div>}
              <div className="admin-document-list admin-event-list">
                <div className="admin-list-heading event-list-heading"><div><h3>Event submissions</h3><small>{pendingEventCount} pending · {adminEvents.length} total</small></div><span>{visibleAdminEvents.length}</span></div>
                <div className="admin-event-filters"><label><span>Search</span><input type="search" value={adminEventSearch} onChange={(event) => setAdminEventSearch(event.target.value)} placeholder="Event or location" /></label><label><span>Status</span><select value={adminEventStatus} onChange={(event) => setAdminEventStatus(event.target.value)}><option value="pending">Pending approval</option><option value="approved">Approved</option><option value="rejected">Rejected</option><option value="all">All events</option></select></label></div>
                {visibleAdminEvents.length === 0 ? <div className="admin-empty">No events match these filters.</div> : visibleAdminEvents.map((item) => <article key={item.id}><div><span className={`status ${item.status || 'pending'}`}>{item.status || 'pending'}</span>{item.is_published && <span className="status event-live-status">Live</span>}<p>{formatAdminEventSchedule(item)}</p><h4>{item.title}</h4><small>{item.category || 'Community'}{item.location_name ? ` · ${item.location_name}` : ''}{item.created_at ? ` · Submitted ${formatDocumentDate(item.created_at.slice(0, 10))}` : ''}</small>{adminEventContact(item) && <small className="event-submitter">Submitted by {adminEventContact(item).contact_name} · <a href={`mailto:${adminEventContact(item).contact_email}`}>{adminEventContact(item).contact_email}</a></small>}</div><div className="admin-document-actions"><button type="button" disabled={busy} onClick={() => editAdminEvent(item)}>Edit</button>{item.status !== 'approved' && <button type="button" className="approve" disabled={busy} onClick={() => reviewAdminEvent(item, 'approved')}>Approve</button>}{item.status !== 'rejected' && <button type="button" className="reject" disabled={busy} onClick={() => reviewAdminEvent(item, 'rejected')}>Reject</button>}</div></article>)}
              </div>
            </div>}

            {adminView === 'notices' && <div className="admin-layout notice-admin-layout">
              <form className="document-upload-form notice-editor" onSubmit={handleNoticeSubmit}>
                <div><p className="eyebrow">{editingNotice ? 'Edit Notice' : 'New Notice'}</p><h3>{editingNotice ? 'Update public notice' : 'Create public notice'}</h3></div>
                <label>Notice title<input type="text" value={noticeForm.title} onChange={(event) => setNoticeForm({ ...noticeForm, title: event.target.value })} maxLength="180" required /></label>
                <div className="admin-field-grid"><label>Notice type<select value={noticeForm.notice_type} onChange={(event) => setNoticeForm({ ...noticeForm, notice_type: event.target.value })}>{noticeTypes.map((type) => <option key={type}>{type}</option>)}</select></label><label>Posted date<input type="date" value={noticeForm.posted_at} onChange={(event) => setNoticeForm({ ...noticeForm, posted_at: event.target.value })} required /></label></div>
                <label>Short summary<textarea value={noticeForm.summary} onChange={(event) => setNoticeForm({ ...noticeForm, summary: event.target.value })} maxLength="1200" rows="4" required /></label>
                <label>Full details<textarea value={noticeForm.body} onChange={(event) => setNoticeForm({ ...noticeForm, body: event.target.value })} maxLength="10000" rows="6" /></label>
                <div className="admin-field-grid"><label>Deadline (Eastern)<input type="datetime-local" value={noticeForm.deadline_at} onChange={(event) => setNoticeForm({ ...noticeForm, deadline_at: event.target.value })} /></label><label>Archive after<input type="date" value={noticeForm.expires_at} onChange={(event) => setNoticeForm({ ...noticeForm, expires_at: event.target.value })} /></label></div>
                <div className="admin-field-grid"><label>Contact name<input type="text" value={noticeForm.contact_name} onChange={(event) => setNoticeForm({ ...noticeForm, contact_name: event.target.value })} maxLength="180" /></label><label>Contact phone<input type="tel" value={noticeForm.contact_phone} onChange={(event) => setNoticeForm({ ...noticeForm, contact_phone: event.target.value })} maxLength="40" /></label></div>
                <label>Submission address<textarea value={noticeForm.submission_address} onChange={(event) => setNoticeForm({ ...noticeForm, submission_address: event.target.value })} maxLength="500" rows="3" /></label>
                <div className="admin-field-grid"><label>External link<input type="url" value={noticeForm.action_url} onChange={(event) => setNoticeForm({ ...noticeForm, action_url: event.target.value })} placeholder="https://" /></label><label>Button label<input type="text" value={noticeForm.action_label} onChange={(event) => setNoticeForm({ ...noticeForm, action_label: event.target.value })} maxLength="80" placeholder="Learn more" /></label></div>
                <label className="file-field">{editingNotice?.attachment_path ? 'Replace PDF attachment' : 'PDF attachment'}<input type="file" accept="application/pdf,.pdf" onChange={(event) => setNoticeFile(event.target.files?.[0] || null)} /><span>{editingNotice?.attachment_name ? `Current: ${editingNotice.attachment_name}. Choose a file only to replace it.` : 'Optional · PDF only · 25 MB maximum'}</span></label>
                <div className="admin-field-grid"><label>Status<select value={noticeForm.status} onChange={(event) => setNoticeForm({ ...noticeForm, status: event.target.value })}><option value="draft">Draft</option><option value="published">Published</option><option value="archived">Archived</option></select></label><label className="publish-check"><input type="checkbox" checked={noticeForm.is_featured} onChange={(event) => setNoticeForm({ ...noticeForm, is_featured: event.target.checked })} /> Feature this notice</label></div>
                <div className="notice-form-actions"><button type="submit" disabled={busy}>{busy ? 'Saving…' : editingNotice ? 'Save changes' : 'Create notice'}</button><button type="button" className="button-secondary" onClick={() => setPreviewNotice('form')}>Preview</button>{editingNotice && <button type="button" className="button-secondary" onClick={resetNoticeEditor}>Cancel edit</button>}</div>
              </form>
              <div className="admin-document-list admin-notice-list"><div className="admin-list-heading"><h3>All public notices</h3><span>{notices.length}</span></div>{notices.length === 0 ? <div className="admin-empty">No notices have been created.</div> : notices.map((item) => <article key={item.id}><div><span className={`status ${item.status}`}>{item.status}</span>{item.is_featured && <span className="status featured">Featured</span>}<p>{item.notice_type} · {formatDocumentDate(item.posted_at)}</p><h4>{item.title}</h4><small>{item.attachment_name ? `${item.attachment_name} · ${formatFileSize(item.attachment_size)}` : 'No PDF attachment'}{item.expires_at ? ` · Archives ${formatDocumentDate(item.expires_at)}` : ''}</small></div><div className="admin-document-actions"><button type="button" onClick={() => editNotice(item)}>Edit</button><button type="button" onClick={() => setPreviewNotice(item)}>Preview</button><button type="button" onClick={() => setNoticeStatus(item, item.status === 'published' ? 'draft' : 'published')}>{item.status === 'published' ? 'Unpublish' : 'Publish'}</button>{item.status !== 'archived' && <button type="button" onClick={() => setNoticeStatus(item, 'archived')}>Archive</button>}{item.attachment_path && <button type="button" disabled={Boolean(taggingPath)} onClick={() => autoRepairPdf(item.attachment_path, item.title, loadAdminNotices)}>{taggingPath === item.attachment_path ? 'Repairing…' : 'Auto-repair'}</button>}<button type="button" className="danger" onClick={() => deletePublicNotice(item)}>Delete</button></div></article>)}</div>
            </div>}

            {adminView === 'meetings' && <div className="admin-layout meeting-admin-layout">
              <form className="document-upload-form meeting-editor" onSubmit={handleMeetingSubmit}>
                <div><p className="eyebrow">{editingMeeting ? 'Edit Record' : 'New Meeting Record'}</p><h3>{editingMeeting ? 'Update meeting file' : 'Upload agenda or minutes'}</h3></div>
                <label>Meeting date<input type="date" value={meetingForm.meeting_date} onChange={(event) => setMeetingForm({ ...meetingForm, meeting_date: event.target.value })} min={getPublicRecordRetentionCutoff()} required /></label>
                <div className="admin-field-grid"><label>Meeting type<select value={meetingForm.meeting_type} onChange={(event) => setMeetingForm({ ...meetingForm, meeting_type: event.target.value })}>{!meetingTypes.includes(meetingForm.meeting_type) && <option>{meetingForm.meeting_type}</option>}{meetingTypes.map((type) => <option key={type}>{type}</option>)}</select></label><label>Document type<select value={meetingForm.document_type} onChange={(event) => setMeetingForm({ ...meetingForm, document_type: event.target.value })}><option>Agenda</option><option>Minutes</option></select></label></div>
                <label>Display title <span className="optional-label">Optional</span><input type="text" value={meetingForm.title} onChange={(event) => setMeetingForm({ ...meetingForm, title: event.target.value })} maxLength="180" placeholder="Generated from the date and meeting type" /></label>
                <label className="file-field">{editingMeeting?.storage_path || editingMeeting?.external_url ? 'Replace PDF' : 'PDF file'}<input type="file" accept="application/pdf,.pdf" onChange={(event) => setMeetingFile(event.target.files?.[0] || null)} required={!editingMeeting} /><span>{editingMeeting ? `Current source: ${editingMeeting.file_name || 'legacy county website link'}. Choose a file only to replace it.` : 'PDF only · 25 MB maximum'}</span></label>
                <label className="publish-check"><input type="checkbox" checked={meetingForm.is_published} onChange={(event) => setMeetingForm({ ...meetingForm, is_published: event.target.checked })} /> Publish immediately</label>
                <div className="notice-form-actions"><button type="submit" disabled={busy}>{busy ? 'Saving…' : editingMeeting ? 'Save changes' : 'Upload record'}</button>{editingMeeting && <button type="button" className="button-secondary" onClick={resetMeetingEditor}>Cancel edit</button>}</div>
              </form>
              <div className="admin-document-list admin-meeting-list"><div className="admin-list-heading admin-meeting-heading"><div><h3>Meeting records</h3><small>{adminYearMeetingDocuments.length} files</small></div><select aria-label="Filter meeting records by year" value={adminMeetingYear} onChange={(event) => setAdminMeetingYear(event.target.value)}>{meetingYears.map((item) => <option key={item}>{item}</option>)}</select></div>{adminYearMeetingDocuments.length === 0 ? <div className="admin-empty">No meeting records for {adminMeetingYear}.</div> : adminYearMeetingDocuments.map((item) => <article key={item.id}><div><span className={item.is_published ? 'status published' : 'status draft'}>{item.is_published ? 'Published' : 'Draft'}</span><span className="status meeting-document-status">{item.document_type}</span><p>{formatDocumentDate(item.meeting_date)} · {item.meeting_type}</p><h4>{item.title}</h4><small>{item.file_name ? `${item.file_name} · ${formatFileSize(item.file_size)}` : 'Legacy county website link'}</small></div><div className="admin-document-actions"><button type="button" onClick={() => editMeetingDocument(item)}>Edit</button><button type="button" onClick={() => toggleMeetingPublished(item)}>{item.is_published ? 'Unpublish' : 'Publish'}</button>{item.storage_path && <button type="button" disabled={Boolean(taggingPath)} onClick={() => autoRepairPdf(item.storage_path, item.title, loadAdminMeetingDocuments)}>{taggingPath === item.storage_path ? 'Repairing…' : 'Auto-repair'}</button>}<button type="button" className="danger" onClick={() => deleteMeetingDocument(item)}>Delete</button></div></article>)}</div>
            </div>}

            {adminView === 'zoning' && <div className="admin-layout zoning-admin-layout">
              {editingZoningDocument ? <form className="document-upload-form zoning-document-editor" onSubmit={handleZoningDocumentSubmit}>
                <div><p className="eyebrow">Edit Zoning PDF</p><h3>Update public document</h3></div>
                <label>Display title<input type="text" value={zoningForm.title} onChange={(event) => setZoningForm({ ...zoningForm, title: event.target.value })} maxLength="180" required /></label>
                <label>Description<textarea value={zoningForm.description} onChange={(event) => setZoningForm({ ...zoningForm, description: event.target.value })} maxLength="1000" rows="4" /></label>
                <label>External PDF link<input type="url" value={zoningForm.external_url} onChange={(event) => setZoningForm({ ...zoningForm, external_url: event.target.value })} maxLength="1000" placeholder="https://" /><span className="admin-field-help">Used when no county-uploaded replacement PDF is available.</span></label>
                <label className="file-field">Replace PDF<input key={editingZoningDocument.document_key} type="file" accept="application/pdf,.pdf" onChange={(event) => setZoningFile(event.target.files?.[0] || null)} /><span>{editingZoningDocument.file_name ? `Current upload: ${editingZoningDocument.file_name}. Choose a file only to replace it (PDF only · ${ZONING_PDF_MAX_MB} MB maximum).` : `Optional · PDF only · ${ZONING_PDF_MAX_MB} MB maximum`}</span></label>
                <label className="publish-check"><input type="checkbox" checked={zoningForm.is_published} onChange={(event) => setZoningForm({ ...zoningForm, is_published: event.target.checked })} /> Show on the public zoning page</label>
                <div className="notice-form-actions"><button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button><button type="button" className="button-secondary" onClick={resetZoningDocumentEditor}>Cancel edit</button></div>
              </form> : <div className="document-upload-form event-editor-empty"><span className="event-editor-icon"><Icon name="zoning" size={28} /></span><p className="eyebrow">Zoning Documents</p><h3>Select a PDF to edit</h3><p>Choose Edit beside a zoning document to change its public title or description, update its link, replace the PDF, or remove it from the public page.</p></div>}
              <div className="admin-document-list zoning-admin-list"><div className="admin-list-heading"><div><h3>Zoning page PDFs</h3><small>Auto-repair imports legacy county PDFs when needed, then runs the same Adobe workflow used for meeting records.</small></div><span>{zoningDocuments.length}</span></div>{zoningDocuments.length === 0 ? <div className="admin-empty">No zoning PDF slots are configured. Run the zoning document setup script.</div> : zoningDocuments.map((item) => <article key={item.document_key}><div><span className={item.is_published ? 'status published' : 'status draft'}>{item.is_published ? 'Published' : 'Hidden'}</span><p>{item.file_name ? 'County upload · Ready for auto-repair' : 'External PDF · Imports automatically'}</p><h4>{item.title}</h4><small>{item.file_name ? `${item.file_name} · ${formatFileSize(item.file_size)}` : item.external_url}</small></div><div className="admin-document-actions"><button type="button" onClick={() => editZoningDocument(item)}>Edit</button><button type="button" disabled={Boolean(taggingPath)} title={item.storage_path ? 'Run Adobe PDF accessibility auto-repair' : 'Import this official county PDF and run Adobe auto-repair'} onClick={() => autoRepairZoningDocument(item)}>{taggingPath === item.storage_path || taggingPath === `zoning-import:${item.document_key}` ? 'Repairing…' : 'Auto-repair'}</button></div></article>)}</div>
            </div>}

            {adminView === 'employee-forms' && <div className="admin-layout zoning-admin-layout">
              {editingEmployeeFormDocument ? <form className="document-upload-form employee-form-document-editor" onSubmit={handleEmployeeFormDocumentSubmit}>
                <div><p className="eyebrow">Edit Department PDF</p><h3>Update public form</h3><small className="event-editor-note">Section: {departmentDocumentGroupTitle(editingEmployeeFormDocument.group_key)}</small></div>
                <label>Display title<input type="text" value={employeeFormDocumentForm.title} onChange={(event) => setEmployeeFormDocumentForm({ ...employeeFormDocumentForm, title: event.target.value })} maxLength="180" required /></label>
                <label>Description <span className="optional-label">Optional</span><textarea value={employeeFormDocumentForm.description} onChange={(event) => setEmployeeFormDocumentForm({ ...employeeFormDocumentForm, description: event.target.value })} maxLength="1000" rows="4" /></label>
                <label>External PDF link<input type="url" value={employeeFormDocumentForm.external_url} onChange={(event) => setEmployeeFormDocumentForm({ ...employeeFormDocumentForm, external_url: event.target.value })} maxLength="1000" placeholder="https://" /><span className="admin-field-help">Used when no county-uploaded replacement PDF is available.</span></label>
                <label className="file-field">Replace PDF<input key={editingEmployeeFormDocument.document_key} type="file" accept="application/pdf,.pdf" onChange={(event) => setEmployeeFormDocumentFile(event.target.files?.[0] || null)} /><span>{editingEmployeeFormDocument.file_name ? `Current upload: ${editingEmployeeFormDocument.file_name}. Choose a file only to replace it (PDF only · ${EMPLOYEE_FORM_PDF_MAX_MB} MB maximum).` : `Optional · PDF only · ${EMPLOYEE_FORM_PDF_MAX_MB} MB maximum`}</span></label>
                <label className="publish-check"><input type="checkbox" checked={employeeFormDocumentForm.is_published} onChange={(event) => setEmployeeFormDocumentForm({ ...employeeFormDocumentForm, is_published: event.target.checked })} /> Show on the public department page</label>
                <div className="notice-form-actions"><button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button><button type="button" className="button-secondary" onClick={resetEmployeeFormDocumentEditor}>Cancel edit</button></div>
              </form> : <div className="document-upload-form event-editor-empty"><span className="event-editor-icon"><Icon name="form" size={28} /></span><p className="eyebrow">Department Forms</p><h3>Select a PDF to edit</h3><p>Choose Edit beside a form to change its title or description, update its external link, replace the PDF, or hide it from the public department page.</p></div>}
              <div className="admin-document-list zoning-admin-list"><div className="admin-list-heading"><div><h3>Department page PDFs</h3><small>Manage Employee Forms and Central Purchasing vendor forms. Uploaded replacements use the county document bucket and can run through the accessibility auto-repair workflow.</small></div><span>{employeeFormDocuments.length}</span></div>{employeeFormDocuments.length === 0 ? <div className="admin-empty">No department PDF slots are configured. Run the department form document setup script.</div> : employeeFormDocuments.map((item) => <article key={item.document_key}><div><span className={item.is_published ? 'status published' : 'status draft'}>{item.is_published ? 'Published' : 'Hidden'}</span><p>{departmentDocumentGroupTitle(item.group_key)} · {item.file_name ? 'County upload' : 'External PDF'}</p><h4>{item.title}</h4><small>{item.file_name ? `${item.file_name} · ${formatFileSize(item.file_size)}` : item.external_url}</small></div><div className="admin-document-actions"><button type="button" onClick={() => editEmployeeFormDocument(item)}>Edit</button>{item.storage_path && <button type="button" disabled={Boolean(taggingPath)} onClick={() => autoRepairPdf(item.storage_path, item.title, loadAdminEmployeeFormDocuments)}>{taggingPath === item.storage_path ? 'Repairing…' : 'Auto-repair'}</button>}</div></article>)}</div>
            </div>}

            {adminView === 'roles' && <div className="admin-layout site-role-admin-layout">
              {editingSiteRole ? <form className="document-upload-form site-role-editor" onSubmit={handleSiteRoleSubmit}>
                <div><p className="eyebrow">Shared website contact</p><h3>Edit staff role</h3><small className="event-editor-note">Saving updates every current page that uses this role.</small></div>
                <label>Department or office<input type="text" value={siteRoleForm.department} onChange={(event) => setSiteRoleForm({ ...siteRoleForm, department: event.target.value })} maxLength="140" required /></label>
                <label>Role title<input type="text" value={siteRoleForm.role_title} onChange={(event) => setSiteRoleForm({ ...siteRoleForm, role_title: event.target.value })} maxLength="180" required /></label>
                <label>Person’s name <span className="optional-label">Leave blank if vacant</span><input type="text" value={siteRoleForm.person_name} onChange={(event) => setSiteRoleForm({ ...siteRoleForm, person_name: event.target.value })} maxLength="140" /></label>
                <label>Email <span className="optional-label">Optional</span><input type="email" value={siteRoleForm.email} onChange={(event) => setSiteRoleForm({ ...siteRoleForm, email: event.target.value })} maxLength="254" /></label>
                <label>Additional email <span className="optional-label">Optional</span><input type="email" value={siteRoleForm.secondary_email} onChange={(event) => setSiteRoleForm({ ...siteRoleForm, secondary_email: event.target.value })} maxLength="254" /></label>
                <label>Phone <span className="optional-label">Optional</span><input type="tel" value={siteRoleForm.phone} onChange={(event) => setSiteRoleForm({ ...siteRoleForm, phone: event.target.value })} maxLength="40" /></label>
                <div className="notice-form-actions"><button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save everywhere'}</button><button type="button" className="button-secondary" onClick={resetSiteRoleEditor}>Cancel edit</button></div>
              </form> : <div className="document-upload-form event-editor-empty"><span className="event-editor-icon"><Icon name="people" size={28} /></span><p className="eyebrow">Staff &amp; roles</p><h3>Select a role to edit</h3><p>Update a name, title, email address, or phone number once. Every current page connected to that role will use the saved information.</p></div>}
              <div className="admin-document-list site-role-admin-list"><div className="admin-list-heading"><div><h3>Shared staff contacts</h3><small>Board members remain in the separate Board tab because each district has an image and mailing address.</small></div><span>{siteRoles.length}</span></div>{siteRoles.length === 0 ? <div className="admin-empty">Staff roles are not configured. Run the site_roles.sql setup script.</div> : siteRoles.map((role) => <article key={role.role_key}><span className="site-role-list-initials" aria-hidden="true">{roleInitials(role)}</span><div><span className="status published">{role.department}</span><p>{role.role_title}</p><h4>{role.person_name || 'Position currently vacant'}</h4><small>{[role.email, role.secondary_email, role.phone].filter(Boolean).join(' · ') || 'No public contact details'}</small></div><div className="admin-document-actions"><button type="button" onClick={() => editSiteRole(role)}>Edit</button></div></article>)}</div>
            </div>}

            {adminView === 'supervisors' && <div className="admin-layout supervisor-admin-layout">
              {editingSupervisor ? <form className="document-upload-form supervisor-editor" onSubmit={handleSupervisorSubmit}>
                <div><p className="eyebrow">District {editingSupervisor.district}</p><h3>Edit Board member</h3></div>
                <div className="supervisor-admin-preview"><img src={editingSupervisor.imageDisplayUrl || editingSupervisor.image_url || SUPERVISOR_FALLBACK_IMAGE_URL} alt="Current Board member" /></div>
                <label>Name<input type="text" value={supervisorForm.name} onChange={(event) => setSupervisorForm({ ...supervisorForm, name: event.target.value })} maxLength="140" required /></label>
                <label>Address line 1<input type="text" value={supervisorForm.address_line_1} onChange={(event) => setSupervisorForm({ ...supervisorForm, address_line_1: event.target.value })} maxLength="180" required /></label>
                <label>Address line 2<input type="text" value={supervisorForm.address_line_2} onChange={(event) => setSupervisorForm({ ...supervisorForm, address_line_2: event.target.value })} maxLength="180" required /></label>
                <label>Phone <span className="optional-label">Optional</span><input type="tel" value={supervisorForm.phone} onChange={(event) => setSupervisorForm({ ...supervisorForm, phone: event.target.value })} maxLength="40" /></label>
                <label className="file-field">Replace image<input key={editingSupervisor.id} type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" onChange={(event) => setSupervisorImage(event.target.files?.[0] || null)} /><span>Optional · JPG, PNG, or WebP · {SUPERVISOR_IMAGE_MAX_MB} MB maximum</span></label>
                <label>External image link <span className="optional-label">Optional</span><input type="url" value={supervisorForm.image_url} onChange={(event) => setSupervisorForm({ ...supervisorForm, image_url: event.target.value })} maxLength="1000" placeholder="https://" /><span className="admin-field-help">Saving a changed link replaces any uploaded image. Uploading a file takes priority.</span></label>
                <label>Image description<input type="text" value={supervisorForm.image_alt} onChange={(event) => setSupervisorForm({ ...supervisorForm, image_alt: event.target.value })} maxLength="240" placeholder={`${supervisorForm.name || 'Board member'}, District ${editingSupervisor.district} supervisor`} /></label>
                <div className="notice-form-actions"><button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save Board member'}</button><button type="button" className="button-secondary" onClick={resetSupervisorEditor}>Cancel edit</button></div>
              </form> : <div className="document-upload-form event-editor-empty"><span className="event-editor-icon"><Icon name="people" size={28} /></span><p className="eyebrow">Board of Supervisors</p><h3>Select a member to edit</h3><p>Choose Edit beside a district to update the representative’s name, mailing address, phone number, or public image.</p></div>}
              <div className="admin-document-list supervisor-admin-list"><div className="admin-list-heading"><div><h3>Board members</h3><small>Public profiles are ordered by district.</small></div><span>{supervisors.length}</span></div>{supervisors.length === 0 ? <div className="admin-empty">Board member records are not configured. Run the board_supervisors.sql setup script.</div> : supervisors.map((item) => <article key={item.id}><img src={item.imageDisplayUrl || item.image_url || SUPERVISOR_FALLBACK_IMAGE_URL} alt="" /><div><span className="status published">District {item.district}</span><p>{item.address_line_1} · {item.address_line_2}</p><h4>{item.name}</h4><small>{item.phone || 'No public phone number'} · {item.image_path ? 'Uploaded image' : 'External image'}</small></div><div className="admin-document-actions"><button type="button" onClick={() => editSupervisor(item)}>Edit</button></div></article>)}</div>
            </div>}

            {adminView === 'documents' && <div className="admin-layout">
              <form className="document-upload-form" onSubmit={handleUpload}>
                <div><p className="eyebrow">New Document</p><h3>Upload a file</h3></div>
                <label>Document title<input type="text" value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} maxLength="180" required /></label>
                <label>Category<select value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })}>{documentCategories.map((category) => <option key={category}>{category}</option>)}</select></label>
                <label>Document date<input type="date" value={form.document_date} onChange={(event) => setForm({ ...form, document_date: event.target.value })} required /></label>
                <label>Description<textarea value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} maxLength="2000" rows="4" /></label>
                <label className="file-field">File<input type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.jpg,.jpeg,.png,.webp" onChange={(event) => setFile(event.target.files?.[0] || null)} required /><span>PDF, Office, spreadsheet, text, or image · 25 MB maximum</span></label>
                <label className="publish-check"><input type="checkbox" checked={form.is_published} onChange={(event) => setForm({ ...form, is_published: event.target.checked })} /> Publish immediately</label>
                <button type="submit" disabled={busy}>{busy ? 'Uploading…' : 'Upload document'}</button>
              </form>
              <div className="admin-document-list"><div className="admin-list-heading"><h3>All documents</h3><span>{documents.length}</span></div>{documents.length === 0 ? <div className="admin-empty">No documents have been uploaded.</div> : documents.map((document) => <article key={document.id}><div><span className={document.is_published ? 'status published' : 'status draft'}>{document.is_published ? 'Published' : 'Draft'}</span><p>{document.category} · {formatDocumentDate(document.document_date)}</p><h4>{document.title}</h4><small>{document.file_name} · {formatFileSize(document.file_size)}</small></div><div className="admin-document-actions"><button type="button" onClick={() => togglePublished(document)}>{document.is_published ? 'Unpublish' : 'Publish'}</button>{document.storage_path?.toLowerCase().endsWith('.pdf') && <button type="button" disabled={Boolean(taggingPath)} onClick={() => autoRepairPdf(document.storage_path, document.title, loadAdminDocuments)}>{taggingPath === document.storage_path ? 'Repairing…' : 'Auto-repair'}</button>}<button type="button" className="danger" onClick={() => deleteDocument(document)}>Delete</button></div></article>)}</div>
            </div>}
          </div>}
        </div>
      </section>

      {showAccountSetup && <div className="account-setup-overlay" role="presentation"><section className="account-setup-dialog" role="dialog" aria-modal="true" aria-labelledby="account-setup-title" aria-describedby="account-setup-description"><span className="account-setup-icon" aria-hidden="true"><Icon name="shield" size={28} /></span><p className="eyebrow">Administrator Invitation</p><h2 id="account-setup-title">Create your account</h2>{!isSupabaseConfigured ? <><p id="account-setup-description">The website cannot verify this invitation until its Supabase connection is configured.</p><button type="button" onClick={cancelAccountSetup}>Return to sign in</button></> : session === undefined ? <p id="account-setup-description">Verifying your invitation…</p> : !session ? <><p id="account-setup-description">This invitation is invalid or has expired. Ask a current administrator to send a new invitation.</p><button type="button" onClick={cancelAccountSetup}>Return to sign in</button></> : <><p id="account-setup-description">Choose a password for <strong>{session.user.email}</strong>. When you’re finished, you’ll continue to the administration page.</p><form onSubmit={handleAccountSetup}><label>New password<input type="password" value={accountPassword} onChange={(event) => setAccountPassword(event.target.value)} minLength="8" autoComplete="new-password" autoFocus required /><span>Use at least 8 characters.</span></label><label>Confirm password<input type="password" value={accountPasswordConfirmation} onChange={(event) => setAccountPasswordConfirmation(event.target.value)} minLength="8" autoComplete="new-password" required /></label>{accountSetupError && <p className="admin-message error" role="alert">{accountSetupError}</p>}<button type="submit" disabled={accountSetupBusy}>{accountSetupBusy ? 'Creating account…' : 'Create account'}</button><button type="button" className="account-setup-secondary" disabled={accountSetupBusy} onClick={cancelAccountSetup}>Cancel and sign out</button></form></>}</section></div>}

      {preview && <div className="notice-preview-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setPreviewNotice(null) }}><section className="notice-preview-dialog" role="dialog" aria-modal="true" aria-labelledby="notice-preview-title"><div className="notice-preview-header"><div><p className="eyebrow">Staff preview</p><h2 id="notice-preview-title">Public notice preview</h2></div><button type="button" onClick={() => setPreviewNotice(null)} aria-label="Close preview">×</button></div><article className={`notice-card${preview.is_featured ? ' notice-card-featured' : ''}`}><div className="notice-card-topline"><span className="notice-card-icon"><Icon name={noticeIcon(preview)} size={25} /></span><span className="notice-type">{preview.notice_type}</span>{preview.posted_at && <time>{formatDocumentDate(preview.posted_at)}</time>}</div><h3>{preview.title || 'Untitled notice'}</h3><p className="notice-summary">{preview.summary || 'The notice summary will appear here.'}</p>{preview.body && <p>{preview.body}</p>}{(preview.deadline_at || preview.contact_name || preview.submission_address) && <dl className="notice-facts">{preview.deadline_at && <div><dt>Deadline</dt><dd>{formatNoticeDeadline(preview.deadline_at)}</dd></div>}{(preview.contact_name || preview.contact_phone) && <div><dt>Contact</dt><dd>{preview.contact_name}<br />{preview.contact_phone}</dd></div>}{preview.submission_address && <div><dt>Submit to</dt><dd>{preview.submission_address}</dd></div>}</dl>}{(preview.action_url || preview.attachment_path || noticeFile) && <span className="notice-action">{preview.action_label || (preview.attachment_path || noticeFile ? 'Download attachment' : 'Learn more')}<Icon name="external" size={18} /></span>}</article></section></div>}
    </main>
  )
}

function CountyAdministrationPage({ page, siteRoles }) {
  const countyAdministrator = getSiteRole(siteRoles, 'county_administrator')
  const administrativeAssistant = getSiteRole(siteRoles, 'administrative_assistant')
  const administrationTeam = [countyAdministrator, administrativeAssistant]

  return (
    <main id="main-content" className="interior-page county-administration-page">
      <PageHero page={page} />

      <section className="section county-office-overview" aria-labelledby="county-office-overview-title">
        <div className="container county-office-overview-grid">
          <div className="county-office-copy">
            <p className="eyebrow">Office of the County Administrator</p>
            <h2 id="county-office-overview-title">Turning county policy into public service</h2>
            <p>The {countyAdministrator.role_title} is appointed by the Lee County Board of Supervisors to serve as the County’s Chief Administrative Officer and as Clerk to the Board.</p>
            <p>The office carries out the day-to-day operations of Lee County government, supervises county staff, implements policies established by the Board, and works with local agencies and community partners to provide services to Lee County citizens.</p>
            <div className="county-office-callout"><Icon name="people" size={27} /><p><strong>Working with the Board of Supervisors</strong><span>The Administrator helps coordinate Board business, supports implementation of Board decisions, and connects county departments with the priorities established by elected leadership.</span></p></div>
          </div>

          <aside className="county-office-contact" aria-label="County Administration contact information">
            <p className="eyebrow light">Visit or contact the office</p>
            <h2>County Administration</h2>
            <div className="county-office-contact-row"><span><Icon name="pin" size={21} /></span><address>Lee County Courthouse<br />Room 111<br />33640 Main Street<br />P.O. Box 367<br />Jonesville, VA 24263</address></div>
            <div className="county-office-contact-row"><span><Icon name="clock" size={21} /></span><p><strong>Office hours</strong><br />8:00 AM–4:30 PM<br />Monday–Friday</p></div>
            <div className="county-office-contact-actions">{countyAdministrator.phone && <a href={phoneHref(countyAdministrator.phone)}><Icon name="phone" size={18} /><span>Call the office<small>{countyAdministrator.phone}</small></span></a>}<div><Icon name="form" size={18} /><span>Fax<small>(276) 346-7712</small></span></div></div>
          </aside>
        </div>
      </section>

      <section className="section county-office-leadership" aria-labelledby="county-office-leadership-title">
        <div className="container">
          <div className="county-office-section-heading"><div><p className="eyebrow">Administration team</p><h2 id="county-office-leadership-title">Here to help Lee County</h2></div><p>Contact the County Administration team with questions about county operations, Board business, or the appropriate office for a county service.</p></div>
          <div className="county-office-staff-grid">
            {administrationTeam.map((role) => <article key={role.role_key}><span className="county-office-initials" aria-hidden="true">{roleInitials(role)}</span><div><p>{role.role_title}</p><h3>{role.person_name || 'Position currently vacant'}</h3>{role.email && <a href={`mailto:${role.email}`}>{role.email} <Icon name="arrow" size={16} /></a>}</div></article>)}
          </div>
        </div>
      </section>

      <section className="county-office-responsibilities" aria-labelledby="county-office-responsibilities-title">
        <div className="container">
          <div className="county-office-responsibilities-heading"><p className="eyebrow light">What the office does</p><h2 id="county-office-responsibilities-title">Leadership across county government</h2><p>The Administration office provides organization, follow-through, and coordination across the work of Lee County.</p></div>
          <div className="county-office-responsibility-grid">{countyAdministrationResponsibilities.map((responsibility, index) => <article key={responsibility.title}><span className="county-office-responsibility-number">0{index + 1}</span><span className="outline-icon"><Icon name={responsibility.icon} size={25} /></span><h3>{responsibility.title}</h3><p>{responsibility.text}</p></article>)}</div>
        </div>
      </section>

      <section className="section county-office-resources" aria-labelledby="county-office-resources-title">
        <div className="container">
          <div className="county-office-section-heading"><div><p className="eyebrow">Related information</p><h2 id="county-office-resources-title">County resources</h2></div><p>Continue to frequently requested government information, public records, meetings, and online services.</p></div>
          <div className="county-office-resource-grid">{countyAdministrationResources.map((resource) => <a href={sitePath(resource.href)} target={resource.external ? '_blank' : undefined} rel={resource.external ? 'noreferrer' : undefined} key={resource.title}><span><Icon name={resource.icon} size={23} /></span><div><h3>{resource.title}</h3><p>{resource.text}</p></div><Icon name={resource.external ? 'external' : 'arrow'} size={18} /></a>)}</div>
        </div>
      </section>
    </main>
  )
}

function BuildingInspectionsPage({ page, siteRoles }) {
  const buildingCodeOfficial = getSiteRole(siteRoles, 'building_code_official')
  const buildingSecretary = getSiteRole(siteRoles, 'planning_zoning_secretary')
  const buildingPhone = buildingCodeOfficial.phone || buildingSecretary.phone
  const buildingTeam = [buildingCodeOfficial, buildingSecretary]

  return (
    <main id="main-content" className="interior-page building-inspections-page">
      <PageHero page={page} />

      <nav className="building-page-nav" aria-label="Building and inspections page sections">
        <div className="container">
          <a href="#permit-requirements">Permit requirements</a>
          <a href="#fee-schedule">Fee schedule</a>
          <a href="#solar-permits">Solar checklist</a>
          <a className="building-page-nav-primary" href={BUILDING_PERMIT_PORTAL_URL} target="_blank" rel="noreferrer">Apply online <Icon name="external" size={16} /></a>
        </div>
      </nav>

      <section className="section building-overview" aria-labelledby="building-overview-title">
        <div className="container building-overview-grid">
          <div className="building-overview-copy">
            <p className="eyebrow">Permits and inspections</p>
            <h2 id="building-overview-title">Start your project with the right permit</h2>
            <p>The Department of Building Safety / Inspection helps property owners, contractors, and businesses understand code requirements and obtain the permits needed for safe construction in Lee County.</p>
            <p>Before construction, demolition, system installation, or a major renovation begins, review the requirements below or contact the office. Staff can help you determine which permits apply to your project.</p>
            <div className="building-overview-actions">
              <a className="building-primary-action" href={BUILDING_PERMIT_PORTAL_URL} target="_blank" rel="noreferrer">Open the permit portal <Icon name="external" size={18} /></a>
              {buildingPhone && <a className="building-secondary-action" href={phoneHref(buildingPhone)}>Call {buildingPhone} <Icon name="phone" size={17} /></a>}
            </div>
            <p className="building-action-note">Applications open in the county’s secure permitting portal in a new tab.</p>
          </div>

          <aside className="building-contact-card" aria-label="Department of Building Safety and Inspection contact information">
            <p className="eyebrow light">Visit or contact the office</p>
            <h2>Building Safety / Inspection</h2>
            <div className="building-staff-list">
              {buildingTeam.map((role) => <article key={role.role_key}><span>{roleInitials(role)}</span><div><p>{role.role_title}</p><h3>{role.person_name || 'Position currently vacant'}</h3>{role.email && <a href={`mailto:${role.email}`}>{role.email}</a>}</div></article>)}
            </div>
            <div className="building-contact-row"><span><Icon name="pin" size={20} /></span><address>Lee County Courthouse<br />2nd Floor, Room 206<br />P.O. Box 367<br />Jonesville, VA 24263</address></div>
            <div className="building-contact-row"><span><Icon name="clock" size={20} /></span><p><strong>Office hours</strong><br />8:00 AM–4:30 PM<br />Monday–Friday</p></div>
            {buildingPhone && <a className="building-contact-phone" href={phoneHref(buildingPhone)}><Icon name="phone" size={19} /><span>Call the department<strong>{buildingPhone}</strong></span></a>}
          </aside>
        </div>
      </section>

      <section className="section building-permits" id="permit-requirements" aria-labelledby="permit-requirements-title">
        <div className="container">
          <div className="building-section-heading"><div><p className="eyebrow">Before work begins</p><h2 id="permit-requirements-title">When do you need a building permit?</h2></div><p>A permit is required for new construction, additions, and major renovations in Lee County, including the work listed below.</p></div>
          <ol className="building-requirements-list">{buildingPermitRequirements.map((requirement, index) => <li key={requirement}><span>{String(index + 1).padStart(2, '0')}</span><p>{requirement}</p></li>)}</ol>
          <div className="building-permit-help"><span><Icon name="inspection" size={27} /></span><div><h3>Still unsure whether you need a permit?</h3><p>Contact the department before starting work. Staff can help identify the permits and inspections required for your project.</p></div>{buildingPhone && <a href={phoneHref(buildingPhone)}>Call the office <Icon name="arrow" size={17} /></a>}</div>
        </div>
      </section>

      <section className="section building-fees" id="fee-schedule" aria-labelledby="fee-schedule-title">
        <div className="container">
          <div className="building-section-heading"><div><p className="eyebrow">Permit costs</p><h2 id="fee-schedule-title">Building and inspection fee schedule</h2></div><p>Use this schedule to estimate common permit fees. Contact the department to confirm the total for your specific project.</p></div>
          <div className="building-fee-columns">
            {buildingFeeColumns.map((column, columnIndex) => <div className="building-fee-column" key={`fee-column-${columnIndex}`}>{column.map((group) => <article className="building-fee-group" key={group.title}>
              <h3>{group.title}</h3>
              <table><tbody>{group.items.map((item) => <tr key={item.label}><th scope="row">{item.label}{item.note && <small>{item.note}</small>}</th><td>{item.fee}</td></tr>)}</tbody></table>
            </article>)}</div>)}
          </div>
          <div className="building-fee-notes">
            <div><Icon name="briefcase" size={22} /><p><strong>Contractor’s License Tax</strong><span>Applies when the value of work is $150,000 or more. The listed rate is 0.0016 per $100 of value. The tax must be paid before permits are issued.</span></p></div>
            <div><Icon name="form" size={22} /><p><strong>State surcharge</strong><span>All building permits require an additional 2% state surcharge.</span></p></div>
          </div>
        </div>
      </section>

      <section className="section building-solar" id="solar-permits" aria-labelledby="solar-permits-title">
        <div className="container building-solar-layout">
          <div className="building-solar-intro">
            <p className="eyebrow">Small solar PV systems</p>
            <h2 id="solar-permits-title">Rooftop solar permit checklist</h2>
            <p>Prepare these approvals and documents before applying for a residential solar photovoltaic permit.</p>
            <div className="building-solar-note"><Icon name="inspection" size={25} /><p><strong>Separate permit required</strong><span>Standby generators require a separate permit.</span></p></div>
          </div>
          <ol className="building-solar-checklist">{solarPermitChecklist.map((item, index) => <li key={item.title}><span>{index + 1}</span><div><h3>{item.title}</h3><p>{item.text}</p></div></li>)}</ol>
        </div>
      </section>
    </main>
  )
}

function ZoningDepartmentPage({ page, siteRoles }) {
  const [zoningDocuments, setZoningDocuments] = useState(fallbackZoningDocuments.map((document) => ({ ...document, downloadUrl: document.external_url })))
  const [documentsLoading, setDocumentsLoading] = useState(Boolean(supabase))
  const zoningAdministrator = getSiteRole(siteRoles, 'county_administrator')
  const zoningSecretary = getSiteRole(siteRoles, 'planning_zoning_secretary')
  const zoningPhone = zoningSecretary.phone || zoningAdministrator.phone
  const zoningTeam = [zoningAdministrator, zoningSecretary]

  useEffect(() => {
    let active = true
    if (!supabase) return undefined

    async function loadZoningDocuments() {
      const { data, error } = await supabase
        .from('zoning_documents')
        .select('document_key,title,description,external_url,storage_path,file_name,file_size,display_order,is_published')
        .eq('is_published', true)
        .order('display_order', { ascending: true })

      if (!active) return
      if (error) {
        setDocumentsLoading(false)
        return
      }

      const withUrls = await Promise.all((data || []).map(async (document) => {
        if (!document.storage_path) return { ...document, downloadUrl: document.external_url || '' }
        const { data: signedData } = await supabase.storage
          .from(DOCUMENT_BUCKET)
          .createSignedUrl(document.storage_path, 3600, { download: document.file_name || `${document.document_key}.pdf` })
        return { ...document, downloadUrl: signedData?.signedUrl || document.external_url || '' }
      }))

      if (active) {
        setZoningDocuments(withUrls)
        setDocumentsLoading(false)
      }
    }

    loadZoningDocuments()
    return () => { active = false }
  }, [])

  const documentByKey = new Map(zoningDocuments.map((document) => [document.document_key, document]))

  return (
    <main id="main-content" className="interior-page zoning-department-page">
      <PageHero page={page} />

      <nav className="building-page-nav zoning-page-nav" aria-label="Zoning Department page sections">
        <div className="container">
          <a href="#zoning-documents">Documents & forms</a>
          <a href="#zoning-permits">Permit requirements</a>
          <a href="#manufactured-homes">Manufactured homes</a>
          <a href="#applications-fees">Applications & fees</a>
          <a className="building-page-nav-primary" href={ZONING_PERMIT_PORTAL_URL} target="_blank" rel="noreferrer">Apply online <Icon name="external" size={16} /></a>
        </div>
      </nav>

      <section className="section building-overview zoning-overview" aria-labelledby="zoning-overview-title">
        <div className="container building-overview-grid">
          <div className="building-overview-copy">
            <p className="eyebrow">Planning and zoning assistance</p>
            <h2 id="zoning-overview-title">Start with the right zoning information</h2>
            <p>The Zoning Department helps property owners, residents, and businesses understand Lee County’s zoning requirements and prepare applications for new construction, additions, manufactured homes, special uses, variances, and rezoning requests.</p>
            <p>Before beginning a project, review the permit information below or contact the office. Staff can help confirm the property’s zoning classification and explain the approvals that may be required.</p>
            <div className="building-overview-actions">
              <a className="building-primary-action" href={ZONING_PERMIT_PORTAL_URL} target="_blank" rel="noreferrer">Open the zoning portal <Icon name="external" size={18} /></a>
              <a className="building-secondary-action" href="#zoning-documents">View forms and documents <Icon name="form" size={17} /></a>
            </div>
            <div className="zoning-planning-notice">
              <span><Icon name="map" size={25} /></span>
              <div><p className="eyebrow">Zoning map review</p><h3>Planning Commission review in progress</h3><p>The Planning Commission is reviewing the Zoning Map for potential revisions as land-use patterns change. The Commission will keep the public informed as the process develops and meets on the third Wednesday of each month. Contact {zoningSecretary.person_name || `the ${zoningSecretary.role_title}`} with questions about the review.</p></div>
            </div>
          </div>

          <aside className="building-contact-card" aria-label="Zoning Department contact information">
            <p className="eyebrow light">Visit or contact the office</p>
            <h2>Zoning Department</h2>
            <div className="building-staff-list">
              {zoningTeam.map((role) => <article key={role.role_key}><span>{roleInitials(role)}</span><div><p>{role.role_title}</p><h3>{role.person_name || 'Position currently vacant'}</h3>{role.email && <a href={`mailto:${role.email}`}>{role.email}</a>}</div></article>)}
            </div>
            <div className="building-contact-row"><span><Icon name="pin" size={20} /></span><address>Lee County Courthouse<br />Room 206<br />P.O. Box 912<br />Jonesville, VA 24263</address></div>
            <div className="building-contact-row"><span><Icon name="clock" size={20} /></span><p><strong>Office hours</strong><br />8:00 AM–12:00 PM<br />1:00 PM–4:30 PM<br />Monday–Friday</p></div>
            {zoningPhone && <a className="building-contact-phone" href={phoneHref(zoningPhone)}><Icon name="phone" size={19} /><span>Call the department<strong>{zoningPhone}</strong></span></a>}
          </aside>
        </div>
      </section>

      <section className="section zoning-documents" id="zoning-documents" aria-labelledby="zoning-documents-title" aria-busy={documentsLoading}>
        <div className="container">
          <div className="building-section-heading"><div><p className="eyebrow">Official resources</p><h2 id="zoning-documents-title">Documents and application forms</h2></div><p>Open the current zoning ordinance, comprehensive plan, or application form. Applications may be completed on a computer, but a printed copy must be brought to the office for filing.</p></div>
          {zoningDocuments.length > 0 ? <div className="zoning-document-grid">{zoningDocuments.map((document) => <article key={document.document_key}>
            <span className="zoning-document-icon"><Icon name={document.document_key.includes('application') ? 'form' : document.document_key === 'comprehensive-plan' ? 'map' : 'code'} size={25} /></span>
            <p>{document.document_key.includes('application') ? 'Application form' : 'County document'}</p>
            <h3>{document.title}</h3>
            <div>{document.description}</div>
            {document.downloadUrl ? <a href={document.downloadUrl} download={document.file_name || true}>Download PDF <Icon name="form" size={17} /></a> : <span className="download-unavailable">PDF temporarily unavailable</span>}
          </article>)}</div> : <div className="document-state"><Icon name="form" size={28} /><h3>No zoning documents are published</h3><p>Contact the Zoning Department for current forms and documents.</p></div>}
          <div className="zoning-document-note"><Icon name="form" size={23} /><p><strong>Printed copies are available</strong><span>Copies of the Zoning Ordinance, Subdivision Ordinance, and Comprehensive Plan are available from the office for $25 due to the size of the documents.</span></p></div>
        </div>
      </section>

      <section className="section building-permits zoning-permits" id="zoning-permits" aria-labelledby="zoning-permits-title">
        <div className="container">
          <div className="building-section-heading"><div><p className="eyebrow">Before work begins</p><h2 id="zoning-permits-title">When do you need a zoning permit?</h2></div><p>A zoning permit is required for new construction, additions, and major renovations in Lee County, including the work listed below.</p></div>
          <ol className="building-requirements-list">{zoningPermitRequirements.map((requirement, index) => <li key={requirement}><span>{String(index + 1).padStart(2, '0')}</span><p>{requirement}</p></li>)}</ol>
          <div className="building-permit-help"><span><Icon name="zoning" size={27} /></span><div><h3>Still unsure whether you need a zoning permit?</h3><p>Contact the department before starting work. Staff can help identify the zoning approvals and other permits required for your project.</p></div>{zoningPhone && <a href={phoneHref(zoningPhone)}>Call the office <Icon name="phone" size={17} /></a>}</div>
        </div>
      </section>

      <section className="section zoning-manufactured" id="manufactured-homes" aria-labelledby="manufactured-homes-title">
        <div className="container zoning-manufactured-layout">
          <div className="zoning-manufactured-intro">
            <p className="eyebrow light">Manufactured home procedures</p>
            <h2 id="manufactured-homes-title">Moving a home to your property</h2>
            <p>If you plan to move a new or used manufactured home to a lot that currently has no other dwellings, complete these steps in order.</p>
            <div><Icon name="notice" size={24} /><p><strong>Zoning matters</strong><span>Properties zoned A-1 or R-2 may proceed directly to a zoning permit. Other zoning classifications require a variance first.</span></p></div>
          </div>
          <ol className="zoning-manufactured-steps">{manufacturedHomeSteps.map((step, index) => <li key={step}><span>{index + 1}</span><p>{step}</p></li>)}</ol>
        </div>
      </section>

      <section className="section zoning-applications" id="applications-fees" aria-labelledby="applications-fees-title">
        <div className="container">
          <div className="building-section-heading"><div><p className="eyebrow">Prepare your filing</p><h2 id="applications-fees-title">Application requirements and fees</h2></div><p>Bring the completed application and supporting documents to the Zoning Department. Contact the office before filing if your project has unusual circumstances.</p></div>
          <div className="zoning-application-grid">{zoningApplicationRequirements.map((application) => {
            const applicationDocument = documentByKey.get(application.documentKey)
            return <article key={application.title}>
              <div className="zoning-application-heading"><span><Icon name="form" size={22} /></span><div><p>Application type</p><h3>{application.title}</h3></div></div>
              <ul>{application.items.map((item) => <li key={item}>{item}</li>)}</ul>
              <div className="zoning-application-fee"><span>Filing fee</span><strong>{application.fee}</strong></div>
              {applicationDocument?.downloadUrl && <a href={applicationDocument.downloadUrl} download={applicationDocument.file_name || true}>Download application PDF <Icon name="form" size={16} /></a>}
            </article>
          })}</div>

          <div className="zoning-fee-layout">
            <div><p className="eyebrow">Fee summary</p><h2>Current zoning fees</h2><p>Fees are due when the application or request is filed. Contact the office to confirm the amount and accepted payment methods.</p></div>
            <div className="building-fee-group"><table><tbody>{zoningFees.map((item) => <tr key={item.label}><th scope="row">{item.label}</th><td>{item.fee}</td></tr>)}</tbody></table></div>
          </div>
        </div>
      </section>
    </main>
  )
}

function AnimalControlPage({ page, siteRoles }) {
  const animalControlOfficers = [
    getSiteRole(siteRoles, 'animal_control_chief_deputy'),
    getSiteRole(siteRoles, 'animal_control_deputy'),
  ]
  const officeContact = animalControlOfficers.find((role) => role.phone || role.email) || animalControlOfficers[0]
  const poundGuidelines = [
    { icon: 'clock', title: 'Use posted hours', text: 'Dogs may be brought to the Lee County Pound during posted office hours only.' },
    { icon: 'shield', title: 'Do not leave animals unattended', text: 'Leaving dogs outside the pound when it is unattended is considered abandonment and is subject to prosecution.' },
    { icon: 'form', title: 'Sign a release form', text: 'Owners must complete and sign a release form when surrendering their dogs.' },
    { icon: 'payment', title: 'Owner reclaim fee', text: 'There is a $4-per-day fee for animals reclaimed by their owners.' },
  ]

  return (
    <main id="main-content" className="interior-page animal-control-page">
      <PageHero page={page} />

      <nav className="building-page-nav animal-page-nav" aria-label="Animal Control page sections">
        <div className="container">
          <a href="#animal-control-team">Animal Control team</a>
          <a href="#pound-guidelines">Pound guidelines</a>
          <a href="#animal-adoption">Adoption</a>
          <a href="#animal-control-location">Location</a>
          {officeContact.phone && <a className="building-page-nav-primary" href={phoneHref(officeContact.phone)}>Call Animal Control <Icon name="phone" size={16} /></a>}
        </div>
      </nav>

      <section className="section litter-overview animal-overview" id="animal-control-team" aria-labelledby="animal-control-team-title">
        <div className="container litter-overview-grid">
          <div className="litter-overview-copy">
            <p className="eyebrow">Animal Control team</p>
            <h2 id="animal-control-team-title">Serving residents and animals across Lee County</h2>
            <p>Lee County Animal Control responds to animal-related calls, operates the county pound, assists owners with surrender and reclaim procedures, and helps eligible dogs find adoptive homes.</p>
            <div className="animal-officer-grid">
              {animalControlOfficers.map((role) => <article key={role.role_key}>
                <span className="animal-officer-initials" aria-hidden="true">{roleInitials(role)}</span>
                <div><p>{role.role_title}</p><h3>{role.person_name || 'Position currently vacant'}</h3>{role.email && <a href={`mailto:${role.email}`}>{role.email}</a>}{role.phone && <a href={phoneHref(role.phone)}>{role.phone}</a>}</div>
              </article>)}
            </div>
            <div className="litter-overview-callout"><span><Icon name="phone" size={25} /></span><p><strong>Please direct animal calls to the Animal Control Officer</strong><span>If the officer is unavailable, leave a detailed message and the officer will respond as quickly as possible.</span></p></div>
          </div>

          <aside className="litter-contact-card" aria-label="Lee County Animal Control contact information">
            <p className="eyebrow light">Visit or contact Animal Control</p>
            <h2>Lee County Animal Control</h2>
            <p className="litter-contact-location">County pound and Animal Control office</p>
            <div className="litter-contact-row"><span><Icon name="form" size={20} /></span><address><strong>Mailing address</strong><br />P.O. Box 367<br />Jonesville, VA 24263</address></div>
            <div className="litter-contact-row"><span><Icon name="pin" size={20} /></span><address><strong>Physical address</strong><br />944 Bus Shop Road<br />Jonesville, VA 24263</address></div>
            <div className="litter-contact-row"><span><Icon name="clock" size={20} /></span><p><strong>Office hours</strong><br />8:00–10:00 AM<br />Monday–Friday</p></div>
            {officeContact.phone && <a className="litter-contact-action" href={phoneHref(officeContact.phone)}><Icon name="phone" size={19} /><span>Call Animal Control<strong>{officeContact.phone}</strong></span></a>}
            {officeContact.email && <a className="litter-contact-action" href={`mailto:${officeContact.email}`}><Icon name="mail" size={19} /><span>Email Animal Control<strong>{officeContact.email}</strong></span></a>}
          </aside>
        </div>
      </section>

      <section className="section litter-actions animal-guidelines" id="pound-guidelines" aria-labelledby="pound-guidelines-title">
        <div className="container">
          <div className="litter-section-heading"><div><p className="eyebrow">Before bringing a dog</p><h2 id="pound-guidelines-title">County pound guidelines</h2></div><p>Please follow these requirements for surrendering or reclaiming a dog at the Lee County Pound.</p></div>
          <div className="litter-action-grid">{poundGuidelines.map((guideline) => <article key={guideline.title}><span><Icon name={guideline.icon} size={26} /></span><h3>{guideline.title}</h3><p>{guideline.text}</p></article>)}</div>
        </div>
      </section>

      <section className="section litter-disposal animal-adoption" id="animal-adoption" aria-labelledby="animal-adoption-title">
        <div className="container animal-adoption-layout">
          <div className="litter-disposal-intro"><p className="eyebrow light">Adoption</p><h2 id="animal-adoption-title">Give a dog a new home</h2><p>Adoptions are free to the public. Adopters must sign an Adoption Agreement and a Spay/Neuter Agreement stating that the animal will be spayed or neutered within the required period based on its age.</p>{officeContact.phone && <a href={phoneHref(officeContact.phone)}><Icon name="phone" size={18} /> Ask about available dogs</a>}</div>
          <div className="animal-adoption-card"><span><Icon name="shield" size={31} /></span><p className="eyebrow">Dog bites and urgent response</p><h3>Notify the Lee County Sheriff’s Department</h3><p>In the case of a dog bite, call <strong>276-346-7777</strong>. The Sheriff’s Department will page the Animal Control Officer to respond.</p><a href="tel:2763467777">Call 276-346-7777</a></div>
        </div>
      </section>

      <section className="section animal-location" id="animal-control-location" aria-labelledby="animal-location-title">
        <div className="container animal-location-layout">
          <div><p className="eyebrow">Location</p><h2 id="animal-location-title">Find the Lee County Pound</h2><p>From Highway 58, turn south onto State Route 70 and immediately turn left onto Bus Shop Road. Follow the signs to the pound.</p></div>
          <address><span><Icon name="pin" size={28} /></span><div><strong>Lee County Pound</strong><p>944 Bus Shop Road<br />Jonesville, VA 24263</p></div></address>
        </div>
      </section>
    </main>
  )
}

function CentralAccountingPage({ page, siteRoles }) {
  const accountingClerk = getSiteRole(siteRoles, 'central_accounting_clerk')
  const responsibilities = [
    { icon: 'payment', title: 'Accounts Payable', text: 'Process and pay invoices for county operations, including County and Constitutional Offices.' },
    { icon: 'budget', title: 'Budget', text: 'Assist the County Administrator in developing the annual budget and monitor the budget throughout the fiscal year.' },
    { icon: 'audit', title: 'Financial Accounting', text: 'Work with the Treasurer’s Office to provide accurate financial information to the Board of Supervisors, county departments, and state and federal agencies.' },
    { icon: 'calendar', title: 'Payroll', text: 'Process payroll for approximately 150 employees across County General Government offices and the Department of Social Services.' },
    { icon: 'people', title: 'Personnel and Benefits', text: 'Maintain personnel, time, and leave records and administer insurance, VRS retirement, workers’ compensation, and unemployment matters.' },
  ]

  return (
    <main id="main-content" className="interior-page central-accounting-page">
      <PageHero page={page} />

      <nav className="building-page-nav accounting-page-nav" aria-label="Central Accounting page sections">
        <div className="container">
          <a href="#accounting-overview">Overview</a>
          <a href="#accounting-responsibilities">Responsibilities</a>
          <a href="#accounting-forms">Employee forms</a>
          {accountingClerk.phone && <a className="building-page-nav-primary" href={phoneHref(accountingClerk.phone)}>Call Central Accounting <Icon name="phone" size={16} /></a>}
        </div>
      </nav>

      <section className="section litter-overview accounting-overview" id="accounting-overview" aria-labelledby="accounting-overview-title">
        <div className="container litter-overview-grid">
          <div className="litter-overview-copy">
            <p className="eyebrow">County financial operations</p>
            <h2 id="accounting-overview-title">Supporting responsible county government</h2>
            <p>Under the direction of the County Administrator, the Central Accounting Department is responsible for the county’s overall accounting system.</p>
            <p>The department’s work includes accounts payable, budget development and monitoring, financial accounting, payroll, personnel records, and employee benefits.</p>
            <div className="litter-overview-callout"><span><Icon name="budget" size={25} /></span><p><strong>One office supporting every county department</strong><span>Central Accounting coordinates financial operations for County and Constitutional Offices while working closely with the Treasurer’s Office.</span></p></div>
          </div>

          <aside className="litter-contact-card" aria-label="Central Accounting contact information">
            <p className="eyebrow light">Visit or contact the office</p>
            <h2>{accountingClerk.person_name || 'Central Accounting'}</h2>
            <p className="litter-contact-role">{accountingClerk.role_title}</p>
            <p className="litter-contact-location">Lee County Courthouse · Room 111</p>
            <div className="litter-contact-row"><span><Icon name="pin" size={20} /></span><address>Lee County Courthouse<br />Room 111<br />P.O. Box 367<br />Jonesville, VA 24263</address></div>
            <div className="litter-contact-row"><span><Icon name="clock" size={20} /></span><p><strong>Office hours</strong><br />8:00 AM–4:30 PM<br />Monday–Friday</p></div>
            {accountingClerk.phone && <a className="litter-contact-action" href={phoneHref(accountingClerk.phone)}><Icon name="phone" size={19} /><span>Call Central Accounting<strong>{accountingClerk.phone}</strong></span></a>}
            <a className="litter-contact-action" href="tel:2763467712"><Icon name="form" size={19} /><span>Fax<strong>(276) 346-7712</strong></span></a>
            {accountingClerk.email && <a className="litter-contact-action" href={`mailto:${accountingClerk.email}`}><Icon name="mail" size={19} /><span>Email the Accounting Clerk<strong>{accountingClerk.email}</strong></span></a>}
          </aside>
        </div>
      </section>

      <section className="section accounting-responsibilities" id="accounting-responsibilities" aria-labelledby="accounting-responsibilities-title">
        <div className="container">
          <div className="litter-section-heading"><div><p className="eyebrow">Department responsibilities</p><h2 id="accounting-responsibilities-title">How Central Accounting serves the county</h2></div><p>The department keeps county financial and employee operations accurate, accountable, and moving throughout the year.</p></div>
          <div className="accounting-responsibility-grid">{responsibilities.map((item) => <article key={item.title}><span><Icon name={item.icon} size={27} /></span><h3>{item.title}</h3><p>{item.text}</p></article>)}</div>
        </div>
      </section>

      <section className="accounting-forms" id="accounting-forms" aria-labelledby="accounting-forms-title">
        <div className="container accounting-forms-inner"><span><Icon name="form" size={33} /></span><div><p className="eyebrow light">Form downloads</p><h2 id="accounting-forms-title">Employee forms and benefit resources</h2><p>Open the county’s current employee forms, payroll documents, tax forms, insurance resources, and VRS links.</p></div><a href={sitePath('/employee-forms')}>View employee forms</a></div>
      </section>
    </main>
  )
}

function CentralPurchasingPage({ page, siteRoles }) {
  const purchasingClerk = getSiteRole(siteRoles, 'central_purchasing_clerk')
  const [purchasingDocuments, setPurchasingDocuments] = useState(fallbackEmployeeFormDocuments.filter((document) => document.group_key === 'purchasing').map((document) => ({ ...document, downloadUrl: document.external_url })))
  const [downloadingDocumentKey, setDownloadingDocumentKey] = useState('')
  const [downloadMessage, setDownloadMessage] = useState('')

  useEffect(() => {
    let active = true
    if (!supabase) return undefined

    async function loadPurchasingDocuments() {
      const { data, error } = await supabase
        .from('employee_form_documents')
        .select('document_key,group_key,title,description,external_url,storage_path,file_name,file_size,display_order,is_published')
        .eq('group_key', 'purchasing')
        .eq('is_published', true)
        .order('display_order', { ascending: true })
      if (!active || error) return
      const withUrls = await Promise.all((data || []).map(async (document) => {
        if (!document.storage_path) return { ...document, downloadUrl: document.external_url || '' }
        const { data: signedData } = await supabase.storage.from(DOCUMENT_BUCKET).createSignedUrl(document.storage_path, 3600)
        return { ...document, downloadUrl: signedData?.signedUrl || document.external_url || '' }
      }))
      if (active) setPurchasingDocuments(withUrls)
    }

    loadPurchasingDocuments()
    return () => { active = false }
  }, [])

  async function downloadPurchasingDocument(document) {
    if (!document?.downloadUrl || downloadingDocumentKey) return
    setDownloadingDocumentKey(document.document_key)
    setDownloadMessage('')
    try {
      const response = await fetch(document.downloadUrl)
      if (!response.ok) throw new Error(`Download returned ${response.status}`)
      const blob = await response.blob()
      const objectUrl = URL.createObjectURL(blob)
      const downloadLink = window.document.createElement('a')
      downloadLink.href = objectUrl
      downloadLink.download = document.file_name?.toLowerCase().endsWith('.pdf') ? document.file_name : `${slugify(document.title)}.pdf`
      window.document.body.appendChild(downloadLink)
      downloadLink.click()
      downloadLink.remove()
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
      setDownloadMessage(`${document.title} downloaded.`)
    } catch {
      setDownloadMessage(`The ${document.title} PDF could not be downloaded. Please try again.`)
    } finally {
      setDownloadingDocumentKey('')
    }
  }

  return (
    <main id="main-content" className="interior-page central-purchasing-page">
      <PageHero page={page} />

      <nav className="building-page-nav purchasing-page-nav" aria-label="Central Purchasing page sections">
        <div className="container"><a href="#purchasing-overview">Overview</a><a href="#purchasing-vendors">Vendor forms</a>{purchasingClerk.phone && <a className="building-page-nav-primary" href={phoneHref(purchasingClerk.phone)}>Call Central Purchasing <Icon name="phone" size={16} /></a>}</div>
      </nav>

      <section className="section litter-overview purchasing-overview" id="purchasing-overview" aria-labelledby="purchasing-overview-title">
        <div className="container litter-overview-grid">
          <div className="litter-overview-copy">
            <p className="eyebrow">County procurement</p>
            <h2 id="purchasing-overview-title">Purchasing with accountability</h2>
            <p>The Central Purchasing Department works within the Accounting Department. It processes supply requisitions and issues purchase orders for all county departments.</p>
            <p>The department monitors purchasing against approved departmental budgets to maintain fiscal accountability throughout county government.</p>
            <div className="litter-overview-callout"><span><Icon name="briefcase" size={25} /></span><p><strong>Interested in county purchasing opportunities?</strong><span>Complete the Bidder’s List Form and W-9 below, then return them to the Purchasing Department.</span></p></div>
          </div>

          <aside className="litter-contact-card" aria-label="Central Purchasing contact information">
            <p className="eyebrow light">Visit or contact the office</p>
            <h2>{purchasingClerk.person_name || 'Central Purchasing'}</h2>
            <p className="litter-contact-role">{purchasingClerk.role_title}</p>
            <p className="litter-contact-location">Lee County Courthouse · Room 111</p>
            <div className="litter-contact-row"><span><Icon name="pin" size={20} /></span><address>Lee County Courthouse<br />Room 111<br />P.O. Box 367<br />Jonesville, VA 24263</address></div>
            <div className="litter-contact-row"><span><Icon name="clock" size={20} /></span><p><strong>Office hours</strong><br />8:00 AM–4:30 PM<br />Monday–Friday</p></div>
            {purchasingClerk.phone && <a className="litter-contact-action" href={phoneHref(purchasingClerk.phone)}><Icon name="phone" size={19} /><span>Call Central Purchasing<strong>{purchasingClerk.phone}</strong></span></a>}
            <a className="litter-contact-action" href="tel:2763467712"><Icon name="form" size={19} /><span>Fax<strong>(276) 346-7712</strong></span></a>
            {purchasingClerk.email && <a className="litter-contact-action" href={`mailto:${purchasingClerk.email}`}><Icon name="mail" size={19} /><span>Email the Purchasing Clerk<strong>{purchasingClerk.email}</strong></span></a>}
          </aside>
        </div>
      </section>

      <section className="section purchasing-vendors" id="purchasing-vendors" aria-labelledby="purchasing-vendors-title">
        <div className="container">
          <div className="employee-form-library-heading"><div><p className="eyebrow">Vendors</p><h2 id="purchasing-vendors-title">Join the county bidder list</h2></div><p>Download and complete both forms, then return them to the Purchasing Department.</p></div>
          {downloadMessage && <p className="employee-form-download-status" role="status">{downloadMessage}</p>}
          {purchasingDocuments.length > 0 ? <div className="purchasing-form-grid">{purchasingDocuments.map((document) => <article key={document.document_key}><span><Icon name="form" size={29} /></span><p className="eyebrow">Vendor form</p><h3>{document.title}</h3>{document.description && <p>{document.description}</p>}<button type="button" onClick={() => downloadPurchasingDocument(document)} disabled={Boolean(downloadingDocumentKey)}>{downloadingDocumentKey === document.document_key ? 'Downloading…' : `Download ${document.title}`}</button></article>)}</div> : <div className="county-document-empty"><Icon name="form" size={27} /><h3>No vendor forms are currently published</h3><p>Contact the Purchasing Department for assistance.</p></div>}
        </div>
      </section>
    </main>
  )
}

function EmployeeFormsPage({ page }) {
  const [employeeFormDocuments, setEmployeeFormDocuments] = useState(fallbackEmployeeFormDocuments.map((document) => ({ ...document, downloadUrl: document.external_url })))
  const [downloadingFormKey, setDownloadingFormKey] = useState('')
  const [downloadMessage, setDownloadMessage] = useState('')

  useEffect(() => {
    let active = true
    if (!supabase) return undefined

    async function loadEmployeeFormDocuments() {
      const { data, error } = await supabase
        .from('employee_form_documents')
        .select('document_key,group_key,title,description,external_url,storage_path,file_name,file_size,display_order,is_published')
        .eq('is_published', true)
        .order('display_order', { ascending: true })

      if (!active || error) return
      const withUrls = await Promise.all((data || []).map(async (document) => {
        if (!document.storage_path) return { ...document, downloadUrl: document.external_url || '' }
        const { data: signedData } = await supabase.storage.from(DOCUMENT_BUCKET).createSignedUrl(document.storage_path, 3600)
        return { ...document, downloadUrl: signedData?.signedUrl || document.external_url || '' }
      }))
      if (active) setEmployeeFormDocuments(withUrls)
    }

    loadEmployeeFormDocuments()
    return () => { active = false }
  }, [])

  const formGroups = employeeFormGroups.map((group) => ({
    ...group,
    forms: employeeFormDocuments.filter((document) => document.group_key === group.key),
  })).filter((group) => group.forms.length > 0)
  const employeeLinks = [
    { title: 'Virginia Retirement', href: 'https://www.varetire.org/' },
    { title: 'Minnesota Life', href: 'https://www.lifebenefits.com/' },
    { title: 'Anthem Blue Cross Blue Shield', href: 'https://www.anthem.com/' },
  ]
  const beneficiaryForm = employeeFormDocuments.find((document) => document.group_key === 'vrs')
  const vrsResources = [
    ...(beneficiaryForm?.downloadUrl ? [{ title: beneficiaryForm.title, href: beneficiaryForm.downloadUrl, type: 'PDF form', description: beneficiaryForm.description || '', document: beneficiaryForm }] : []),
    { title: 'VRS Member News Online', href: 'https://www.varetire.org/mnews', type: 'Website' },
    { title: 'Subscribe to the VRS Member Newsletter', href: 'https://us2.list-manage.com/subscribe?u=e5d8fafed3b1583f6e92dfd80&id=6f9996e36f', type: 'Subscription' },
  ]

  async function downloadEmployeeForm(document) {
    if (!document?.downloadUrl || downloadingFormKey) return
    setDownloadingFormKey(document.document_key)
    setDownloadMessage('')
    try {
      const response = await fetch(document.downloadUrl)
      if (!response.ok) throw new Error(`Download returned ${response.status}`)
      const blob = await response.blob()
      const objectUrl = URL.createObjectURL(blob)
      const downloadLink = window.document.createElement('a')
      downloadLink.href = objectUrl
      downloadLink.download = document.file_name?.toLowerCase().endsWith('.pdf') ? document.file_name : `${slugify(document.title)}.pdf`
      window.document.body.appendChild(downloadLink)
      downloadLink.click()
      downloadLink.remove()
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
      setDownloadMessage(`${document.title} downloaded.`)
    } catch {
      setDownloadMessage(`The ${document.title} PDF could not be downloaded. Please try again.`)
    } finally {
      setDownloadingFormKey('')
    }
  }

  return (
    <main id="main-content" className="interior-page employee-forms-page">
      <PageHero page={page} />

      <nav className="building-page-nav employee-forms-nav" aria-label="Employee Forms page sections">
        <div className="container">
          <a href="#enrollment-forms">Enrollment</a>
          <a href="#tax-forms">Taxes</a>
          <a href="#payroll-forms">Payroll</a>
          <a href="#employee-links">Employee links</a>
          <a href="#vrs-resources">VRS</a>
        </div>
      </nav>

      <section className="employee-forms-instructions" aria-labelledby="employee-forms-instructions-title">
        <div className="container"><span><Icon name="form" size={29} /></span><div><p className="eyebrow">Before submitting a form</p><h2 id="employee-forms-instructions-title">Complete online, then print and deliver</h2><p>PDF files can be filled out online; however, you will need to print the completed form and bring it to the Payroll Department.</p></div></div>
      </section>

      <section className="section employee-form-library" aria-labelledby="employee-form-library-title">
        <div className="container">
          <div className="employee-form-library-heading"><div><p className="eyebrow">Forms library</p><h2 id="employee-form-library-title">Employee and payroll documents</h2></div><p>Select a form to download the county’s current PDF directly to your device.</p></div>
          {downloadMessage && <p className="employee-form-download-status" role="status">{downloadMessage}</p>}
          <div className="employee-form-group-grid">{formGroups.map((group) => <article id={group.id} key={group.id}>
            <p className="eyebrow">{group.eyebrow}</p><h3>{group.title}</h3><p className="employee-form-group-description">{group.description}</p>
            <div>{group.forms.map((form) => <button type="button" onClick={() => downloadEmployeeForm(form)} disabled={Boolean(downloadingFormKey)} key={form.document_key}><span><small>{downloadingFormKey === form.document_key ? 'Downloading…' : 'Download PDF'}</small><strong>{form.title}</strong>{form.description && <em>{form.description}</em>}</span><Icon name="form" size={18} /></button>)}</div>
          </article>)}</div>
        </div>
      </section>

      <section className="section employee-benefit-resources" aria-labelledby="employee-benefit-resources-title">
        <div className="container">
          <div className="employee-form-library-heading"><div><p className="eyebrow">Benefits and retirement</p><h2 id="employee-benefit-resources-title">Employee links and VRS resources</h2></div><p>Connect with benefit providers, retirement information, and VRS forms.</p></div>
          <div className="employee-resource-columns">
            <article id="employee-links"><span className="employee-resource-icon"><Icon name="link" size={27} /></span><p className="eyebrow">Employee links</p><h3>Benefits and retirement providers</h3><div>{employeeLinks.map((item) => <a href={item.href} target="_blank" rel="noreferrer" key={item.title}><strong>{item.title}</strong><Icon name="external" size={17} /></a>)}</div></article>
            <article id="vrs-resources"><span className="employee-resource-icon"><Icon name="employment" size={27} /></span><p className="eyebrow">VRS</p><h3>Virginia Retirement System</h3><div>{vrsResources.map((item) => item.document ? <button type="button" onClick={() => downloadEmployeeForm(item.document)} disabled={Boolean(downloadingFormKey)} key={item.title}><span><small>{downloadingFormKey === item.document.document_key ? 'Downloading…' : 'Download PDF'}</small><strong>{item.title}</strong>{item.description && <em>{item.description}</em>}</span><Icon name="form" size={17} /></button> : <a href={item.href} target="_blank" rel="noreferrer" key={item.title}><span><small>{item.type}</small><strong>{item.title}</strong></span><Icon name="external" size={17} /></a>)}</div></article>
          </div>
        </div>
      </section>
    </main>
  )
}

function LitterControlRecyclingPage({ page, siteRoles }) {
  const residentActions = [
    { icon: 'recycle', title: 'Do not litter', text: 'Keep a litter bag in your vehicle. Free litter bags are available by contacting the Litter Control Office.' },
    { icon: 'property', title: 'Keep property clear', text: 'Remove litter and clutter such as old cars, appliances, garbage, and scrap metal. Many metal items may be accepted by local scrap yards.' },
    { icon: 'people', title: 'Volunteer', text: 'Call the Litter Control Office to ask about cleanup projects and other ways to get involved.' },
    { icon: 'road', title: 'Report problem areas', text: 'Report illegal dumping and heavily littered roads so the Litter Control Office can identify locations that need attention.' },
  ]
  const transferStationFees = [
    { label: 'General waste', fee: '$37.50', unit: 'per ton' },
    { label: 'Tires', fee: '$60.00', unit: 'per ton' },
    { label: 'Metal', fee: 'Free', unit: 'no charge' },
  ]
  const litterCoordinator = getSiteRole(siteRoles, 'litter_control_coordinator')

  return (
    <main id="main-content" className="interior-page litter-control-page">
      <PageHero page={page} />

      <nav className="building-page-nav litter-page-nav" aria-label="Litter Control and Recycling page sections">
        <div className="container">
          <a href="#keep-lee-county-beautiful">How you can help</a>
          <a href="#waste-disposal">Waste disposal</a>
          <a href="#litter-programs">Litter programs</a>
          <a href="#recycling-status">Recycling status</a>
          {litterCoordinator.phone && <a className="building-page-nav-primary" href={phoneHref(litterCoordinator.phone)}>Call the office <Icon name="phone" size={16} /></a>}
        </div>
      </nav>

      <section className="section litter-overview" aria-labelledby="litter-overview-title">
        <div className="container litter-overview-grid">
          <div className="litter-overview-copy">
            <p className="eyebrow">Litter prevention and responsible disposal</p>
            <h2 id="litter-overview-title">A cleaner county starts with all of us</h2>
            <p>Lee County citizens have inherited a beautiful part of the world—glorious mountains, rolling hills, deep green valleys, and remarkable streams. Protecting that landscape is a responsibility we share.</p>
            <p>The Litter Control and Recycling Office coordinates cleanup efforts, responds to reports of illegal dumping and heavily littered roads, and connects residents with practical ways to keep Lee County beautiful.</p>
            <div className="litter-overview-callout"><span><Icon name="recycle" size={27} /></span><p><strong>Free litter bags are available</strong><span>Contact the Litter Control Office to request a litter bag for your vehicle.</span></p></div>
          </div>

          <aside className="litter-contact-card" aria-label="Litter Control and Recycling contact information">
            <p className="eyebrow light">Visit or contact the office</p>
            <h2>{litterCoordinator.person_name || litterCoordinator.role_title}</h2>
            {litterCoordinator.person_name && <p className="litter-contact-role">{litterCoordinator.role_title}</p>}
            <p className="litter-contact-location">Office located at the Lee County Transfer Station</p>
            <div className="litter-contact-row"><span><Icon name="pin" size={20} /></span><address>P.O. Box 367<br />Jonesville, VA 24263</address></div>
            <div className="litter-contact-row"><span><Icon name="clock" size={20} /></span><p><strong>Office hours</strong><br />8:00–10:00 AM<br />Monday–Friday</p></div>
            {litterCoordinator.phone && <a className="litter-contact-action" href={phoneHref(litterCoordinator.phone)}><Icon name="phone" size={19} /><span>Call the office<strong>{litterCoordinator.phone}</strong></span></a>}
            {litterCoordinator.email && <a className="litter-contact-action" href={`mailto:${litterCoordinator.email}`}><Icon name="form" size={19} /><span>Email Litter Control<strong>{litterCoordinator.email}</strong></span></a>}
            {litterCoordinator.secondary_email && <a className="litter-contact-action" href={`mailto:${litterCoordinator.secondary_email}`}><Icon name="form" size={19} /><span>Additional email contact<strong>{litterCoordinator.secondary_email}</strong></span></a>}
          </aside>
        </div>
      </section>

      <section className="section litter-actions" id="keep-lee-county-beautiful" aria-labelledby="litter-actions-title">
        <div className="container">
          <div className="litter-section-heading"><div><p className="eyebrow">Everyday stewardship</p><h2 id="litter-actions-title">How you can keep Lee County beautiful</h2></div><p>Small, practical actions help protect roadsides, neighborhoods, waterways, and the mountain landscape we all share.</p></div>
          <div className="litter-action-grid">{residentActions.map((action) => <article key={action.title}><span><Icon name={action.icon} size={26} /></span><h3>{action.title}</h3><p>{action.text}</p></article>)}</div>
        </div>
      </section>

      <section className="section litter-disposal" id="waste-disposal" aria-labelledby="waste-disposal-title">
        <div className="container">
          <div className="litter-disposal-layout">
            <div className="litter-disposal-intro"><p className="eyebrow light">Solid waste disposal</p><h2 id="waste-disposal-title">Bring non-household waste to the transfer station</h2><p>Building debris, tree trimmings, and other solid waste that is not household garbage should be taken to the Lee County Transfer Station in Jonesville.</p>{litterCoordinator.phone && <a href={phoneHref(litterCoordinator.phone)}><Icon name="phone" size={18} /> Call to confirm disposal details</a>}</div>
            <div className="litter-fee-grid" aria-label="Transfer station prices">{transferStationFees.map((item) => <article key={item.label}><span>{item.label}</span><strong>{item.fee}</strong><small>{item.unit}</small></article>)}</div>
          </div>
          <div className="litter-convenience-callout"><span><Icon name="map" size={27} /></span><div><p className="eyebrow">Free for Lee County residents</p><h3>Use a county convenience center for household items</h3><p>Convenience centers are located throughout the county and accept household garbage, white goods such as metal appliances, mattresses, and couches.</p></div></div>
        </div>
      </section>

      <section className="section litter-programs" id="litter-programs" aria-labelledby="litter-programs-title">
        <div className="container">
          <div className="litter-section-heading"><div><p className="eyebrow">County cleanup efforts</p><h2 id="litter-programs-title">Litter Control programs</h2></div><p>County programs coordinate recurring roadside cleanup and community service work across Lee County.</p></div>
          <div className="litter-program-grid">
            <article><span className="litter-program-icon"><Icon name="road" size={28} /></span><div><p className="eyebrow">Roadside cleanup</p><h3>Lee County Assign-A-Highway Program</h3><ul><li>Probationers are assigned a one-mile stretch of highway to clean once every two weeks.</li><li>As of May 1, 2009, Lee County had 120 participants.</li></ul></div></article>
            <article><span className="litter-program-icon"><Icon name="people" size={28} /></span><div><p className="eyebrow">Court partnership</p><h3>Community Service Program</h3><p>The Litter Control Office receives community service workers through the court system to support cleanup efforts.</p></div></article>
          </div>
        </div>
      </section>

      <section className="litter-recycling-status" id="recycling-status" aria-labelledby="recycling-status-title">
        <div className="container litter-recycling-status-inner"><span><Icon name="recycle" size={34} /></span><div><p className="eyebrow light">Recycling update</p><h2 id="recycling-status-title">Recycling program suspended</h2><p>Due to poor market conditions for recycled products, the Lee County recycling program has been suspended indefinitely.</p></div></div>
      </section>
    </main>
  )
}

function VictimWitnessProgramPage({ page, siteRoles }) {
  const victimRights = [
    'Protection from further harm or reprisal through appropriate bail and release conditions',
    'Respect, dignity, and fairness throughout the criminal justice process',
    'An opportunity to address the circuit court when sentence is imposed',
    'Timely notice of judicial proceedings',
    'Restitution when ordered by the court',
    'Notice of an offender’s release from custody or escape',
    'An opportunity to confer with the prosecution',
  ]
  const supportServices = [
    { icon: 'shield', title: 'Protection and safety', text: 'Get information about protective orders, safety planning, and available protections in cases involving abuse, violence, force, threats, or stalking.' },
    { icon: 'columns', title: 'Courtroom support', text: 'Ask about court accompaniment, preparation, a separate waiting area, interpreter services, and what to expect during a court appearance.' },
    { icon: 'property', title: 'Property and restitution', text: 'Receive help seeking the return of eligible property held as evidence and documenting crime-related losses for possible restitution.' },
    { icon: 'briefcase', title: 'Employer intercession', text: 'The program can help explain protections that may apply when a subpoena or criminal proceeding requires time away from work.' },
    { icon: 'payment', title: 'Witness expenses', text: 'Victims and witnesses traveling from out of town may qualify for certain court-attendance expenses. Contact the program before traveling.' },
    { icon: 'resources', title: 'Referrals and assistance', text: 'Connect with crisis services, emergency assistance, social services, victim compensation, and other local or statewide resources.' },
  ]
  const compensationHelp = [
    'Medical and dental expenses',
    'Trauma-related counseling',
    'Partial loss of earnings',
    'Funeral and burial expenses',
    'Certain safety or relocation costs',
    'Other eligible crime-related expenses',
  ]
  const victimWitnessDirector = getSiteRole(siteRoles, 'victim_witness_director')

  return (
    <main id="main-content" className="interior-page victim-witness-page">
      <PageHero page={page} />

      <section className="victim-safety-banner" aria-label="Immediate safety information">
        <div className="container victim-safety-inner"><span><Icon name="shield" size={27} /></span><div><strong>Are you in immediate danger?</strong><p>Call 911 now. The Victim/Witness Assistance Program is not an emergency response service.</p></div><a href="tel:911">Call 911</a></div>
      </section>

      <nav className="building-page-nav victim-page-nav" aria-label="Victim/Witness Assistance page sections">
        <div className="container">
          <a href="#victim-rights">Your rights</a>
          <a href="#victim-support">Support services</a>
          <a href="#victim-notifications">Notifications</a>
          <a href="#victim-compensation">Financial assistance</a>
          {victimWitnessDirector.phone && <a className="building-page-nav-primary" href={phoneHref(victimWitnessDirector.phone)}>Call the program <Icon name="phone" size={16} /></a>}
        </div>
      </nav>

      <section className="section victim-overview" aria-labelledby="victim-overview-title">
        <div className="container victim-overview-grid">
          <div className="victim-overview-copy">
            <p className="eyebrow">Here to help</p>
            <h2 id="victim-overview-title">Guidance through the criminal justice process</h2>
            <p>The Lee County Victim/Witness Assistance Program helps victims and witnesses understand the court process, exercise available rights, prepare for proceedings, and connect with practical support.</p>
            <p>Services may include case information, court accompaniment, safety planning, help with victim impact statements, employer intercession, restitution guidance, referrals, and assistance applying to the Virginia Victims Fund.</p>
            <div className="victim-overview-callout"><Icon name="people" size={27} /><p><strong>You do not have to navigate this alone</strong><span>Contact the program when you have questions about your case, court attendance, notifications, or available support.</span></p></div>
          </div>

          <aside className="victim-contact-card" aria-label="Lee County Victim/Witness Assistance Program contact information">
            <p className="eyebrow light">Local program contact</p>
            <h2>{victimWitnessDirector.person_name || 'Position currently vacant'}</h2>
            <p className="victim-contact-role">{victimWitnessDirector.role_title}</p>
            <div className="victim-contact-row"><span><Icon name="pin" size={20} /></span><address>P.O. Box 177<br />Jonesville, VA 24263</address></div>
            {victimWitnessDirector.phone && <a className="victim-contact-action" href={phoneHref(victimWitnessDirector.phone)}><Icon name="phone" size={19} /><span>Call the program<strong>{victimWitnessDirector.phone}</strong></span></a>}
            {victimWitnessDirector.email && <a className="victim-contact-action" href={`mailto:${victimWitnessDirector.email}`}><Icon name="form" size={19} /><span>Email the director<strong>{victimWitnessDirector.email}</strong></span></a>}
          </aside>
        </div>
      </section>

      <section className="section victim-rights" id="victim-rights" aria-labelledby="victim-rights-title">
        <div className="container">
          <div className="victim-section-heading"><div><p className="eyebrow">Virginia’s Victim Bill of Rights</p><h2 id="victim-rights-title">Fairness, dignity, information, and a meaningful role</h2></div><p>Article I, Section 8-A of the Constitution of Virginia recognizes important rights for victims in criminal prosecutions.</p></div>
          <div className="victim-rights-layout">
            <ol className="victim-rights-list">{victimRights.map((right) => <li key={right}><span><Icon name="shield" size={18} /></span><p>{right}</p></li>)}</ol>
            <aside className="victim-definition-card"><span><Icon name="people" size={29} /></span><p className="eyebrow">Who is a victim?</p><h3>Virginia law includes more than the person directly harmed</h3><p>A victim may be someone who experiences physical, psychological, or economic harm as the direct result of a felony or certain misdemeanors.</p><ul><li>Spouses and children of victims may be included.</li><li>Parents, guardians, and siblings of minor, incapacitated, or homicide victims may also qualify.</li><li>Foster parents or other caregivers may qualify in certain circumstances.</li></ul></aside>
          </div>
          <div className="victim-rights-resources"><p><strong>Some rights require you to request services or keep your contact information current.</strong><span>The local program can explain the steps that apply to your case.</span></p><a href="https://law.lis.virginia.gov/constitution/article1/section8-A/" target="_blank" rel="noreferrer">Read Article I, Section 8-A <Icon name="external" size={17} /></a><a href="https://www.dcjs.virginia.gov/sites/dcjs.virginia.gov/files/publications/victims/crime-victim-witness-rights-card-english.pdf" target="_blank" rel="noreferrer">Open the state rights card <Icon name="external" size={17} /></a></div>
        </div>
      </section>

      <section className="section victim-support" id="victim-support" aria-labelledby="victim-support-title">
        <div className="container">
          <div className="victim-section-heading"><div><p className="eyebrow">Protection and court assistance</p><h2 id="victim-support-title">Support before, during, and after court</h2></div><p>Available services depend on the case and your circumstances. The program can help identify the right next step.</p></div>
          <div className="victim-support-grid">{supportServices.map((service) => <article key={service.title}><span><Icon name={service.icon} size={26} /></span><h3>{service.title}</h3><p>{service.text}</p></article>)}</div>
        </div>
      </section>

      <section className="section victim-notifications" id="victim-notifications" aria-labelledby="victim-notifications-title">
        <div className="container">
          <div className="victim-section-heading victim-section-heading-light"><div><p className="eyebrow light">Court and custody updates</p><h2 id="victim-notifications-title">Register to receive the notifications you need</h2></div><p>Different systems cover court dates, local or regional jails, and Virginia Department of Corrections custody.</p></div>
          <div className="victim-notification-grid">
            <article><span className="victim-notification-icon"><Icon name="calendar" size={27} /></span><p className="eyebrow light">Court dates</p><h3>Keep your information current</h3><p>Provide your current name, address, and phone number to the Commonwealth’s Attorney’s Office or Victim/Witness Program if you want advance notice of preliminary hearings, trials, and sentencing hearings.</p>{victimWitnessDirector.phone && <a href={phoneHref(victimWitnessDirector.phone)}>Call the local program</a>}</article>
            <article><span className="victim-notification-icon"><Icon name="notice" size={27} /></span><p className="eyebrow light">Local and regional jails</p><h3>Virginia VINE</h3><p>VINE provides free, confidential custody-status information and notifications for people held in Virginia’s local and regional jails.</p><div><a href="https://www.vinelink.com/" target="_blank" rel="noreferrer">Open VINELink <Icon name="external" size={16} /></a><a href="tel:18004674943">1-800-467-4943</a></div></article>
            <article><span className="victim-notification-icon"><Icon name="shield" size={27} /></span><p className="eyebrow light">State custody</p><h3>VADOC NAAVI</h3><p>NAAVI is a separate registration system for victims seeking status notifications and post-sentencing services for people in Virginia Department of Corrections custody.</p><div><a href="https://naavi.virginia.gov/" target="_blank" rel="noreferrer">Register with NAAVI <Icon name="external" size={16} /></a><a href="tel:18005604292">1-800-560-4292</a></div></article>
          </div>
          <p className="victim-notification-note"><Icon name="notice" size={20} /><span>VINE and NAAVI are separate systems. Registration in one does not register you for the other.</span></p>
        </div>
      </section>

      <section className="section victim-input" aria-labelledby="victim-input-title">
        <div className="container victim-input-layout">
          <div className="victim-input-intro"><p className="eyebrow">Your voice in the process</p><h2 id="victim-input-title">Courtroom participation and victim impact</h2><p>Victims may have opportunities to be present, provide information, and explain how a crime has affected their lives.</p></div>
          <div className="victim-input-cards">
            <article><span><Icon name="columns" size={25} /></span><div><h3>Right to remain in the courtroom</h3><p>Victims generally have the right to remain in the courtroom during proceedings the defendant attends. In a case involving a victim under 18, the court may allow a chosen adult support person to remain if that person is not a material witness.</p></div></article>
            <article><span><Icon name="form" size={25} /></span><div><h3>Victim Impact Statement</h3><p>In eligible cases, a written Victim Impact Statement gives the victim an opportunity to describe the physical, emotional, and financial effects of the crime for the court’s consideration at sentencing.</p></div></article>
          </div>
        </div>
      </section>

      <section className="section victim-compensation" id="victim-compensation" aria-labelledby="victim-compensation-title">
        <div className="container victim-compensation-layout">
          <div className="victim-compensation-copy"><p className="eyebrow">Virginia Victims Fund</p><h2 id="victim-compensation-title">Help with eligible crime-related expenses</h2><p>The Virginia Victims Fund may reimburse certain unreimbursed expenses for eligible victims of violent crime and qualifying family members. Eligibility, deadlines, and documentation requirements depend on the crime and when it occurred.</p><p>The Lee County Victim/Witness Assistance Program can help you understand the application process. Final eligibility decisions are made by the Virginia Victims Fund on an individual basis.</p><div className="victim-compensation-actions">{victimWitnessDirector.phone && <a href={phoneHref(victimWitnessDirector.phone)}><Icon name="phone" size={18} /> Call the local program</a>}<a href="https://vvf.virginia.gov/" target="_blank" rel="noreferrer">Visit the Virginia Victims Fund <Icon name="external" size={17} /></a></div></div>
          <aside className="victim-compensation-card"><p className="eyebrow">Expenses may include</p><ul>{compensationHelp.map((item) => <li key={item}><Icon name="shield" size={17} />{item}</li>)}</ul><div><span>Virginia Victims Fund</span><a href="tel:18005524007">1-800-552-4007</a><small>Apply promptly and respond to requests for documents so applicable deadlines can be met.</small></div></aside>
        </div>
      </section>

      <section className="victim-page-note"><div className="container"><Icon name="form" size={22} /><p><strong>General information only.</strong> This page summarizes available services and is not legal advice. Rights and procedures can depend on the facts of a case and current Virginia law. Contact the Lee County Victim/Witness Assistance Program for case-specific guidance.</p></div></section>
    </main>
  )
}

function BoardOfSupervisorsPage({ page, siteRoles }) {
  const fallbackSupervisors = fallbackBoardSupervisors.map((supervisor) => ({ ...supervisor, imageDisplayUrl: supervisor.image_url }))
  const [supervisors, setSupervisors] = useState(fallbackSupervisors)
  const countyAdministrator = getSiteRole(siteRoles, 'county_administrator')

  useEffect(() => {
    let active = true
    if (!supabase) return undefined

    async function loadSupervisors() {
      const { data, error } = await supabase
        .from('board_supervisors')
        .select('id,district,name,address_line_1,address_line_2,phone,image_url,image_path,image_alt')
        .order('district', { ascending: true })

      if (!active || error || !data?.length) return
      const withImages = await withSupervisorImageUrls(data)
      if (active) setSupervisors(withImages)
    }

    loadSupervisors()
    return () => { active = false }
  }, [])

  return (
    <main id="main-content" className="interior-page board-supervisors-page">
      <PageHero page={page} />

      <section className="section board-supervisors-section" aria-labelledby="board-supervisors-title">
        <div className="container">
          <div className="board-supervisors-heading"><div><p className="eyebrow">Your district representatives</p><h2 id="board-supervisors-title">Serving every part of Lee County</h2></div><p>The Board of Supervisors is Lee County’s governing body. Each member represents one of the county’s five election districts.</p></div>
          <div className="board-supervisor-grid">
            {supervisors.map((supervisor) => <article key={supervisor.id || supervisor.district}>
              <div className="board-supervisor-image"><img src={supervisor.imageDisplayUrl || supervisor.image_url || SUPERVISOR_FALLBACK_IMAGE_URL} alt={supervisor.image_alt || `${supervisor.name}, District ${supervisor.district} supervisor`} onError={(event) => { event.currentTarget.src = countyLogo }} /></div>
              <div className="board-supervisor-card-body">
                <p>District {supervisor.district}</p>
                <h3>{supervisor.name}</h3>
                <address>{supervisor.address_line_1}<br />{supervisor.address_line_2}</address>
                {supervisor.phone && <a href={`tel:${supervisor.phone.replace(/\D/g, '')}`}><Icon name="phone" size={18} /><span><small>Phone</small><strong>{supervisor.phone}</strong></span></a>}
              </div>
            </article>)}
          </div>
        </div>
      </section>

      <section className="board-supervisors-resources" aria-labelledby="board-resources-title">
        <div className="container board-supervisors-resources-inner">
          <div><p className="eyebrow light">Board information</p><h2 id="board-resources-title">Follow the work of the Board</h2><p>Review meeting records, find upcoming county dates, or contact County Administration for help reaching the appropriate office.</p></div>
          <nav aria-label="Board of Supervisors resources">
            <a href={sitePath('/meeting-minutes')}><span><Icon name="meeting" size={24} /></span><strong>Meetings & agendas</strong></a>
            <a href={sitePath('/calendar')}><span><Icon name="calendar" size={24} /></span><strong>County calendar</strong></a>
            <a href={sitePath('/county-administration')}><span><Icon name="building" size={24} /></span><strong>County Administration</strong></a>
          </nav>
        </div>
      </section>

      <section className="section board-governance-section" aria-labelledby="board-governance-title">
        <div className="container board-governance-layout">
          <div className="board-governance-copy">
            <p className="eyebrow">About the Board</p>
            <h2 id="board-governance-title">Governing Lee County</h2>
            <p>The Board of Supervisors is the governing body of Lee County. Its five members represent the county’s five districts and are each elected to a four-year term.</p>
            <p>The Board sets County ordinances, policies, and procedures. It also approves the County’s spending budget, sets tax rates, and appoints Lee County citizens to boards, authorities, commissions, and committees.</p>
          </div>
          <aside className="board-meeting-card" aria-labelledby="board-meeting-title">
            <span className="board-meeting-icon" aria-hidden="true"><Icon name="calendar" size={27} /></span>
            <div>
              <p className="eyebrow">Meeting schedule</p>
              <h3 id="board-meeting-title">Regular monthly meetings</h3>
              <p>The Board of Supervisors meets on the third Tuesday of every month at 6:00 PM in the General District Courtroom on the third floor of the Lee County Courthouse.</p>
              <p className="board-meeting-note"><Icon name="info" size={18} />Recessed and special called meetings are set as needed.</p>
            </div>
          </aside>
        </div>
      </section>

      <section className="board-foia-section" aria-labelledby="board-foia-title">
        <div className="container board-foia-layout">
          <div className="board-foia-copy">
            <p className="eyebrow light">Public records</p>
            <h2 id="board-foia-title">Freedom of Information Act inquiries</h2>
            <p>{countyAdministrator.person_name ? `${countyAdministrator.role_title} ${countyAdministrator.person_name}` : `The ${countyAdministrator.role_title}`} is Lee County’s designated Freedom of Information Act (FOIA) officer. All requests for information under the Freedom of Information Act should be made in writing and directed to the contact listed here.</p>
          </div>
          <address className="board-foia-contact">
            <div className="board-foia-name"><span><Icon name="form" size={23} /></span><p><strong>{countyAdministrator.person_name || 'Position currently vacant'}</strong><small>{countyAdministrator.role_title}</small></p></div>
            <div className="board-foia-detail"><Icon name="pin" size={20} /><p><small>Postal mail</small><span>P.O. Box 367<br />Jonesville, VA 24263</span></p></div>
            {countyAdministrator.email && <div className="board-foia-detail"><Icon name="mail" size={20} /><p><small>Email</small><a href={`mailto:${countyAdministrator.email}`}>{countyAdministrator.email}</a></p></div>}
          </address>
        </div>
      </section>
    </main>
  )
}

function InteriorPage({ page, siteRoles }) {
  if (page?.kind === 'animal-control') return <AnimalControlPage page={page} siteRoles={siteRoles} />
  if (page?.kind === 'central-accounting') return <CentralAccountingPage page={page} siteRoles={siteRoles} />
  if (page?.kind === 'central-purchasing') return <CentralPurchasingPage page={page} siteRoles={siteRoles} />
  if (page?.kind === 'employee-forms') return <EmployeeFormsPage page={page} />
  if (page?.kind === 'county-administration') return <CountyAdministrationPage page={page} siteRoles={siteRoles} />
  if (page?.kind === 'building-inspections') return <BuildingInspectionsPage page={page} siteRoles={siteRoles} />
  if (page?.kind === 'zoning-department') return <ZoningDepartmentPage page={page} siteRoles={siteRoles} />
  if (page?.kind === 'litter-control-recycling') return <LitterControlRecyclingPage page={page} siteRoles={siteRoles} />
  if (page?.kind === 'victim-witness-program') return <VictimWitnessProgramPage page={page} siteRoles={siteRoles} />
  if (page?.kind === 'board-of-supervisors') return <BoardOfSupervisorsPage page={page} siteRoles={siteRoles} />
  if (page?.category === 'Public Notices') return <PublicNoticesPage page={page} siteRoles={siteRoles} />
  if (page?.kind === 'meetings') return <MeetingArchivePage page={page} />
  if (page?.kind === 'documents') return <PublicDocumentLibrary page={page} />
  if (page?.kind === 'calendar') return <CountyCalendarPage page={page} />

  if (!page) {
    return (
      <main id="main-content" className="interior-page">
        <section className="interior-hero compact-interior-hero">
          <div className="container interior-hero-content">
            <p className="eyebrow light">Lee County, Virginia</p>
            <h1>Page not found</h1>
            <p>The page you requested could not be found.</p>
            <a className="interior-home-link" href={sitePath('/')}>Return to the homepage <Icon name="arrow" size={18} /></a>
          </div>
        </section>
      </main>
    )
  }

  return (
    <main id="main-content" className="interior-page">
      <section className="interior-hero">
        <div className="interior-hero-pattern" aria-hidden="true" />
        <div className="container interior-hero-content">
          <nav className="breadcrumbs" aria-label="Breadcrumb"><a href={sitePath('/')}>Home</a><Icon name="chevron" size={14} /><span>{page.navTitle}</span></nav>
          <p className="eyebrow light">{page.eyebrow}</p>
          <h1>{page.title}</h1>
          <p>{page.intro}</p>
        </div>
      </section>

      <section className="section interior-content">
        <div className="container">
          <div className="interior-overview">
            <div><p className="eyebrow">Overview</p><h2>{page.heading}</h2></div>
            <p>{page.overview}</p>
          </div>
          <div className="interior-card-grid">
            {page.cards.map((card) => {
              const isExternal = card.href?.startsWith('http')
              return <a className="interior-card" href={sitePath(card.href || '#page-contact')} target={isExternal ? '_blank' : undefined} rel={isExternal ? 'noreferrer' : undefined} key={card.title}>
                <span className="service-icon"><Icon name={card.icon} size={27} /></span>
                <span className="interior-card-number">{String(page.cards.indexOf(card) + 1).padStart(2, '0')}</span>
                <h3>{card.title}</h3>
                <p>{card.text}</p>
                <span className="learn-more">{isExternal ? 'Visit official website' : 'View information'} <Icon name={isExternal ? 'external' : 'arrow'} size={17} /></span>
              </a>
            })}
          </div>
        </div>
      </section>

      <section className="page-contact" id="page-contact">
        <div className="container page-contact-inner">
          <div><p className="eyebrow light">Need more help?</p><h2>Connect with Lee County</h2><p>Visit the homepage to explore county services, public information, community resources, and important updates.</p></div>
          <a href={sitePath('/')}>Visit the homepage <Icon name="arrow" size={19} /></a>
        </div>
      </section>
    </main>
  )
}

function CountyServicesDirectory({ siteRoles }) {
  const [category, setCategory] = useState('all')
  const [search, setSearch] = useState('')
  const normalizedSearch = search.trim().toLowerCase()
  const compactSearch = normalizedSearch.replace(/[^a-z0-9]/g, '')
  const serviceRoleKeys = {
    'Animal Control': 'animal_control_chief_deputy',
    'Central Accounting': 'central_accounting_clerk',
    'Central Purchasing': 'central_purchasing_clerk',
    'County Administration': 'county_administrator',
    'Building Safety / Inspection': 'building_code_official',
    'Zoning Department': 'planning_zoning_secretary',
    'Litter Control / Recycling': 'litter_control_coordinator',
    'Victim/Witness Advocate': 'victim_witness_director',
  }
  const effectiveCountyServices = countyServiceDirectory.map((service) => {
    const roleKey = serviceRoleKeys[service.title]
    if (!roleKey) return service
    return { ...service, phone: getSiteRole(siteRoles, roleKey).phone || service.phone }
  })
  const categoryLabel = (value) => countyServiceCategories.find((item) => item.value === value)?.label || value
  const filteredServices = effectiveCountyServices.filter((service) => {
    if (category !== 'all' && service.category !== category) return false
    if (!normalizedSearch) return true
    const searchable = `${service.title} ${service.phone} ${categoryLabel(service.category)}`.toLowerCase()
    return searchable.includes(normalizedSearch) || searchable.replace(/[^a-z0-9]/g, '').includes(compactSearch)
  })
  const hasActiveFilters = category !== 'all' || Boolean(normalizedSearch)

  function clearServiceFilters() {
    setCategory('all')
    setSearch('')
  }

  function displayPhone(value) {
    const digits = value.replace(/\D/g, '')
    return digits.length === 10 ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : value
  }

  return (
    <section className="section services-section county-services-section" id="services" aria-labelledby="services-heading">
      <div className="container">
        <div className="county-services-heading"><div><p className="eyebrow">County Services</p><h2 id="services-heading">Find the right office</h2></div><p>Search Lee County departments, constitutional offices, public safety agencies, community services, and courts. Call directly or continue to an office website.</p></div>

        <div className="county-service-tools" aria-label="County service filters">
          <label className="county-service-search"><span>Search county services</span><div><Icon name="search" size={19} /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by office, service, or phone" /></div></label>
          <div className="county-service-filter">
            <div className="county-service-filter-heading"><span>Filter by service type</span>{hasActiveFilters && <button type="button" onClick={clearServiceFilters}>Clear filters</button>}</div>
            <div className="county-service-filter-options" role="group" aria-label="Filter county services by type">
              <button type="button" aria-pressed={category === 'all'} onClick={() => setCategory('all')}>All services <span>{effectiveCountyServices.length}</span></button>
              {countyServiceCategories.map((item) => <button type="button" aria-pressed={category === item.value} onClick={() => setCategory(item.value)} key={item.value}>{item.label} <span>{effectiveCountyServices.filter((service) => service.category === item.value).length}</span></button>)}
            </div>
          </div>
          <p className="county-service-results" aria-live="polite">Showing <strong>{filteredServices.length}</strong> of {effectiveCountyServices.length} county services</p>
        </div>

        {filteredServices.length > 0 ? <div className="county-service-grid">{filteredServices.map((service) => {
          const isExternal = service.href?.startsWith('http')
          return <article className="county-service-card" key={service.title}>
            <div className="county-service-card-top"><span className="service-icon"><Icon name={service.icon} size={25} /></span><span>{categoryLabel(service.category)}</span></div>
            <h3>{service.title}</h3>
            <a className="county-service-phone" href={`tel:${service.phone.replace(/\D/g, '')}`}><Icon name="phone" size={18} /><span><small>Phone</small><strong>{displayPhone(service.phone)}</strong></span></a>
            <div className="county-service-card-action">{service.href ? <a href={isExternal ? service.href : sitePath(service.href)} target={isExternal ? '_blank' : undefined} rel={isExternal ? 'noreferrer' : undefined}>{isExternal ? 'Visit website' : 'Department page'} <Icon name={isExternal ? 'external' : 'arrow'} size={17} /></a> : <span>Call this office for assistance</span>}</div>
          </article>
        })}</div> : <div className="county-service-empty" role="status"><Icon name="search" size={27} /><h3>No matching offices</h3><p>Try another office name, service type, or phone number.</p><button type="button" onClick={clearServiceFilters}>Show all services</button></div>}
      </div>
    </section>
  )
}

function App() {
  const [menuOpen, setMenuOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [searchMessage, setSearchMessage] = useState('')
  const siteRoles = useSiteRoles()
  const requestedPath = routePath(window.location.pathname)
  const currentPath = initialAuthRedirect.type === 'invite' ? '/admin' : requestedPath
  const currentPage = interiorPages[currentPath]

  useEffect(() => {
    if (initialAuthRedirect.type !== 'invite' || requestedPath === '/admin') return
    window.history.replaceState(window.history.state, '', `${sitePath('/admin')}${window.location.search}${window.location.hash}`)
  }, [requestedPath])

  useEffect(() => {
    document.title = currentPath === '/'
      ? 'Lee County, Virginia | Where Virginia Begins'
      : `${currentPath === '/admin' ? 'Administration' : (currentPage?.navTitle || 'Page Not Found')} | Lee County, Virginia`
  }, [currentPage, currentPath])

  function handleSearch(event) {
    event.preventDefault()
    const cleanQuery = query.trim()
    setSearchMessage(cleanQuery ? `Showing results for “${cleanQuery}”` : 'Enter a service, department, or topic to search.')
  }

  return (
    <div className="site-shell">
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <div className="utility-bar">
        <div className="container utility-inner">
          <p>Welcome to Lee County, Virginia — Where Virginia Begins</p>
          <div className="utility-links" aria-label="Utility navigation">
            <a href={sitePath('/calendar')}>County Calendar</a><a href={sitePath('/departments')}>Employment</a><a href="#footer">Contact Us</a>
          </div>
        </div>
      </div>

      <header className="site-header">
        <div className="container header-inner">
          <a className="brand" href={sitePath('/')} aria-label="Lee County, Virginia home">
            <img src={countyLogo} alt="Lee County, Virginia seal" />
            <span className="brand-copy"><strong>Lee County</strong><span>Virginia</span></span>
          </a>
          <button className="menu-toggle" type="button" aria-expanded={menuOpen} aria-controls="primary-navigation" onClick={() => setMenuOpen((open) => !open)}>
            <span className="menu-lines" aria-hidden="true"><i /><i /><i /></span><span>{menuOpen ? 'Close' : 'Menu'}</span>
          </button>
          <nav id="primary-navigation" className={menuOpen ? 'main-nav is-open' : 'main-nav'} aria-label="Primary navigation">
            {navItems.map((item) => <a href={sitePath(item.href)} aria-current={currentPath === item.href ? 'page' : undefined} onClick={() => setMenuOpen(false)} key={item.href}>{item.label}</a>)}
            <a className="header-search" href={sitePath('/#site-search')} onClick={() => setMenuOpen(false)} aria-label="Search this site"><Icon name="search" size={20} /></a>
          </nav>
        </div>
      </header>

      {currentPath === '/admin' ? <AdminPage /> : currentPath === '/' ? <main id="main-content">
        <section className="hero-section" id="top" style={{ '--hero-image': `url(${heroImage})` }}>
          <div className="hero-shade" />
          <div className="container hero-content">
            <p className="eyebrow light">The official website of Lee County, Virginia</p>
            <h1>Where Virginia<br />Begins</h1>
            <p className="hero-intro">Your connection to county services, local government, public information, and the community we call home.</p>
            <form className="site-search-form" id="site-search" role="search" onSubmit={handleSearch}>
              <label htmlFor="county-search">Search Lee County</label>
              <div className="search-field">
                <Icon name="search" size={23} />
                <input id="county-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="What can we help you find?" />
                <button type="submit">Search</button>
              </div>
              {searchMessage && <p className="search-message" role="status">{searchMessage}</p>}
            </form>
          </div>
          <div className="hero-location"><Icon name="pin" size={17} /> Southwest Virginia</div>
        </section>

        <section className="quick-section" aria-labelledby="quick-heading">
          <div className="container">
            <div className="quick-heading-row"><div><p className="eyebrow">Connect with Lee County</p><h2 id="quick-heading">Find what you need</h2></div><p>Quick access to Lee County’s most requested information.</p></div>
            <div className="quick-grid">
              {quickLinks.map((item) => (
                <a className="quick-card" href={sitePath(item.href)} key={item.title}>
                  <span className="icon-box"><Icon name={item.icon} size={27} /></span><span className="card-arrow"><Icon name="chevron" size={18} /></span>
                  <span className="card-copy"><strong>{item.title}</strong><span>{item.description}</span></span>
                </a>
              ))}
            </div>
          </div>
        </section>

        <CountyServicesDirectory siteRoles={siteRoles} />

        <section className="government-section" id="government" aria-labelledby="government-heading">
          <div className="government-intro"><div className="government-pattern" aria-hidden="true" /><div className="government-intro-content"><p className="eyebrow light">Lee County Government</p><h2 id="government-heading">Serving our communities. Building our future.</h2><p>Lee County government provides effective public services, supports our communities, and promotes responsible growth throughout the county.</p><ArrowLink href="#footer">Explore county government</ArrowLink></div></div>
          <div className="government-links">
            {governmentLinks.map((item) => <a href={sitePath(item.href || '#footer')} className="government-link" key={item.title}><span className="outline-icon"><Icon name={item.icon} size={26} /></span><span><strong>{item.title}</strong><small>{item.text}</small></span><Icon name="chevron" size={19} /></a>)}
          </div>
        </section>

        <section className="section community-section" id="community" aria-labelledby="community-heading">
          <div className="container split-layout">
            <div className="community-copy"><p className="eyebrow">Community & Economic Development</p><h2 id="community-heading">Rooted in community.<br />Ready for opportunity.</h2><p>Lee County is home to thriving communities, natural resources, and new possibilities throughout Southwest Virginia.</p><p>Explore resources that support business, property development, tourism, employment, and continued growth.</p><ArrowLink href="#business">Explore development resources</ArrowLink></div>
            <div className="community-links" aria-label="Community and economic development links">
              <a href="#business"><span>01</span><strong>Economic Development</strong><Icon name="arrow" size={20} /></a>
              <a href="#business"><span>02</span><strong>Business Resources</strong><Icon name="arrow" size={20} /></a>
              <a href="#welcome"><span>03</span><strong>Tourism</strong><Icon name="arrow" size={20} /></a>
              <a href="#footer"><span>04</span><strong>Lee County Airport</strong><Icon name="arrow" size={20} /></a>
            </div>
          </div>
        </section>

        <section className="business-section" id="business" aria-labelledby="business-heading">
          <div className="container business-inner">
            <div className="business-copy"><p className="eyebrow light">Doing Business in Lee County</p><h2 id="business-heading">A strong place to start.<br />A smart place to grow.</h2><p>Whether you are starting a business, expanding an operation, or developing property, find the county information you need to move forward.</p></div>
            <div className="business-list">{businessLinks.map((item, index) => <a href="#footer" key={item}><span>0{index + 1}</span>{item}<Icon name="arrow" size={19} /></a>)}</div>
          </div>
        </section>

        <section className="section resources-section" id="resources" aria-labelledby="resources-heading">
          <div className="container">
            <div className="section-heading inline-heading"><div><p className="eyebrow">Community Resources</p><h2 id="resources-heading">Useful links for everyday life</h2></div><p>Important information and connections for residents, businesses, property owners, and visitors.</p></div>
            <div className="resource-grid">{resourceLinks.map((item) => <a className="resource-card" href={sitePath(item.href || '#footer')} key={item.title}><Icon name={item.icon} size={25} /><strong>{item.title}</strong><span>{item.text}</span><Icon name="arrow" size={18} /></a>)}</div>
          </div>
        </section>

        <section className="section public-info-section" id="public-info" aria-labelledby="public-info-heading">
          <div className="container">
            <div className="section-heading centered compact-heading"><p className="eyebrow">Property & Public Information</p><h2 id="public-info-heading">Open information. Easy access.</h2><p>Property, government records, finances, and county operations.</p></div>
            <div className="public-info-grid">{publicInfoLinks.map((item) => <a href={sitePath(item.href || '#footer')} key={item.title}><span className="public-icon"><Icon name={item.icon} size={24} /></span><span><strong>{item.title}</strong><small>{item.text}</small></span><Icon name="chevron" size={18} /></a>)}</div>
          </div>
        </section>

        <section className="section updates-section" id="public-notices" aria-labelledby="updates-heading">
          <div className="container">
            <div className="section-heading updates-heading"><div><p className="eyebrow">Stay Connected</p><h2 id="updates-heading">What’s happening in Lee County</h2></div><ArrowLink href="#calendar">View all news & updates</ArrowLink></div>
            <div className="updates-grid" id="calendar">{updates.map((item) => <a className="update-card" href={sitePath(item.href)} key={item.label}><div className="update-top"><span className="update-icon"><Icon name={item.icon} size={25} /></span><span className="update-label">{item.label}</span></div><small>{item.date}</small><h3>{item.title}</h3><span className="learn-more">Learn more <Icon name="arrow" size={17} /></span></a>)}</div>
          </div>
        </section>

        <section className="welcome-section" id="welcome" aria-labelledby="welcome-heading">
          <div className="welcome-mark" aria-hidden="true">L</div>
          <div className="container welcome-inner"><img src={countyLogo} alt="" /><p className="eyebrow light">Welcome to Lee County</p><h2 id="welcome-heading">Where Virginia Begins</h2><p>From our communities and businesses to our mountains, historic sites, and natural resources, Lee County is a special part of Southwest Virginia.</p><p className="welcome-signoff">Lee County, Virginia <span>•</span> Where Virginia Begins.</p></div>
        </section>
      </main> : <InteriorPage page={currentPage} siteRoles={siteRoles} />}

      <footer className="site-footer" id="footer">
        <div className="container footer-main">
          <div className="footer-brand"><a className="brand footer-logo" href={sitePath('/')}><img src={countyLogo} alt="Lee County, Virginia seal" /><span className="brand-copy"><strong>Lee County</strong><span>Virginia</span></span></a><p>County Administration<br />33640 Main Street<br />Jonesville, Virginia</p></div>
          <div className="footer-column"><h3>Quick Links</h3><a href={sitePath('/')}>Home</a><a href={sitePath('/about')}>About Lee County</a><a href={sitePath('/departments')}>County Departments</a><a href={sitePath('/board-of-supervisors')}>Board of Supervisors</a><a href={sitePath('/public-notices')}>Public Notices</a><a href={sitePath('/meeting-minutes')}>Meetings & Minutes</a><a href={sitePath('/bid-notices')}>Bid Notices</a></div>
          <div className="footer-column"><h3>Government</h3><a href={sitePath('/county-administration')}>County Administration</a><a href={sitePath('/elected-officials')}>Constitutional Offices</a><a href={sitePath('/courts')}>Courts</a><a href={sitePath('/#public-info')}>County Code</a><a href={sitePath('/county-budgets')}>Budgets & Audits</a><a href={sitePath('/#public-info')}>Disbursements</a></div>
          <div className="footer-column"><h3>Community</h3><a href={sitePath('/#community')}>Economic Development</a><a href={sitePath('/about')}>Tourism</a><a href={sitePath('/airport')}>Airport</a><a href={sitePath('/#resources')}>Community Resources</a><a href={sitePath('/#resources')}>County Links</a><a href={sitePath('/departments')}>Employment</a></div>
        </div>
        <div className="footer-bottom"><div className="container"><p>© 2026 Lee County, Virginia. All Rights Reserved.</p><div><a href="#footer">Accessibility</a><a href="#footer">Privacy</a><a href="#footer">Site Map</a><a href={sitePath('/admin')}>Admin</a></div></div></div>
      </footer>
    </div>
  )
}

export default App
