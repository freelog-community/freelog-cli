import { acceptanceCatalog, acceptanceScripts } from './catalog.mjs';
import { scopedReleaseProducer } from './scoped-release-case.mjs';

export const iterationScope = 'iteration';

// These producers consume fresh artifacts created by other producers in the same run.
const versionLifecycle = 'verify-theme-image-full-lifecycle.mjs';
const collectionLifecycle = 'verify-collection-lifecycle.mjs';
const consoleProducer = 'verify-console-roundtrip.mjs';
const prerequisites = new Map([
  ['verify-theme-resource-management.mjs', [versionLifecycle]],
  ['verify-image-resource-management.mjs', [versionLifecycle]],
  [consoleProducer, [versionLifecycle]],
  [collectionLifecycle, [versionLifecycle]],
  ['verify-exhibit-lifecycle.mjs', [collectionLifecycle]],
]);

/** The plan declares cases. Only source-registered producers and their prerequisites can run. */
export function selectIterationAcceptance(plan) {
  const ids = new Set(plan.tasks.filter((task) => task.required).flatMap((task) => task.caseIds));
  const scripts = new Set();
  function include(script) {
    if (!acceptanceScripts().includes(script)) throw new Error('ITERATION_PREREQUISITE_UNAVAILABLE');
    if (scripts.has(script)) return;
    scripts.add(script);
    for (const dependency of prerequisites.get(script) ?? []) include(dependency);
  }
  for (const id of ids) {
    const item = acceptanceCatalog.find((entry) => entry.id === id && entry.kind === 'product-case');
    if (!item?.script || item.gap) throw new Error('ITERATION_CASE_UNAVAILABLE');
    include(item.script);
  }
  // Browser edits and reverse publication change the shared version fixture. Use it for other cases first.
  const browserProducers = [consoleProducer, scopedReleaseProducer];
  const ordered = acceptanceScripts().filter((script) => !browserProducers.includes(script) && scripts.has(script));
  ordered.push(...browserProducers.filter((script) => scripts.has(script)));
  for (const [script, dependencies] of prerequisites) {
    if (
      scripts.has(script) &&
      dependencies.some((dependency) => !ordered.slice(0, ordered.indexOf(script)).includes(dependency))
    )
      throw new Error('ITERATION_PRODUCER_ORDER');
  }
  const browserCases = acceptanceCatalog.filter((item) => browserProducers.includes(item.script) && ids.has(item.id));
  if (
    browserCases.length !== plan.browser.caseIds.length ||
    browserCases.some((item) => !plan.browser.caseIds.includes(item.id))
  )
    throw new Error('ITERATION_BROWSER_PLAN');
  for (const item of browserCases) {
    if (
      item.direction === 'reverse' &&
      !browserCases.some((forward) => forward.direction === 'forward' && forward.resourceKind === item.resourceKind)
    )
      throw new Error('ITERATION_BROWSER_PREDECESSOR');
  }
  const browserCaseIds = browserCases.map((item) => item.id);
  const selectedCases = acceptanceCatalog.filter(
    (item) => scripts.has(item.script) && (!browserProducers.includes(item.script) || browserCaseIds.includes(item.id)),
  );
  return {
    scope: iterationScope,
    scripts: ordered,
    caseIds: selectedCases.map((item) => item.id),
    browserCaseIds,
    needsTty: ordered.some((script) =>
      ['verify-collection-rules.mjs', 'verify-collection-listing.mjs', 'verify-collection-readonly.mjs'].includes(
        script,
      ),
    ),
  };
}
