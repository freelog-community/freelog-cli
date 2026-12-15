#!/usr/bin/env node
/** Same-run author sources are borrowed explicitly; all node-side writes stay on newly created exhibits. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openLifecycle, lifecycleFailure, requireFact } from './acceptance/dev-lifecycle-runtime.mjs';
import { prepareExhibitSource, exerciseExhibit } from './acceptance/exhibit-lifecycle-actions.mjs';
import {
  exhibitLifecycleCases,
  evaluateExhibitLifecycle,
  exhibitSnapshot,
  loadExhibitSources,
} from './acceptance/exhibit-lifecycle-evidence.mjs';
import { writeSuiteCases } from './acceptance/protocol.mjs';

export async function runExhibitLifecycle({ env = process.env, args = process.argv.slice(2) } = {}) {
  let context, cases;
  try {
    context = await openLifecycle('exhibit', env, args, (c) => {
      try {
        c.observations.facts.prerequisites = loadExhibitSources(
          c.observations.evidenceDir,
          c.observations.runId,
          c.observations,
        );
      } catch {
        requireFact(
          false,
          'Same-run installed image and collection lifecycle PASS evidence required before credentials.',
          'BLOCKED',
        );
      }
    });
    const o = context.observations,
      f = o.facts,
      manager = context.work('manager');
    context.login(manager, 'manager-login');
    const cli = (label, args, options) => context.cli(label, args, manager, options);
    f.nodes = cli('owned-nodes', ['node', 'list']);
    const candidates = await context.read('normal-node-candidates', () =>
      context.sdk.Node.nodes({ skip: 0, limit: 50 }),
    );
    const node = candidates.dataList?.find(
      (n) => n.ownerUserId === o.owner.userId && n.nodeType === 0 && n.status === 1,
    );
    requireFact(node, 'No owned normal active node; creating a node is outside this test.', 'BLOCKED');
    const nodeId = node.nodeId;
    f.nodeBefore = await context.read('node-before', () => context.sdk.Node.details({ nodeId }));
    requireFact(
      f.nodeBefore.ownerUserId === o.owner.userId && f.nodeBefore.nodeType === 0 && f.nodeBefore.status === 1,
      'Selected node is not normal/owned.',
      'BLOCKED',
    );
    // The existing node is read-only. A stale quota count cannot fence a real node create.
    f.nodeCreation = 'NOT_TESTED: this journey reads the existing node and never invokes node create.';
    async function inventory(label) {
      const all = [];
      for (let page = 0; page < 10; page++) {
        const data = await context.read(`${label}-${page}`, () =>
          context.sdk.Exhibit.presentables({
            nodeId,
            skip: page * 50,
            limit: 50,
            onlineStatus: 2,
            isLoadPolicyInfo: 1,
          }),
        );
        requireFact(
          Array.isArray(data.dataList) && Number.isSafeInteger(data.totalItem),
          'Node inventory page malformed.',
        );
        all.push(...data.dataList);
        if (all.length >= data.totalItem) {
          requireFact(all.length === data.totalItem, 'Node inventory duplicates/count mismatch.');
          return all.map(exhibitSnapshot);
        }
      }
      requireFact(false, 'Node inventory exceeds finite 500-object read budget.', 'BLOCKED');
    }
    f.originalExhibits = await inventory('old-exhibits-before');
    f.market = {
      all: cli('market-all', ['market', 'search']),
      resource: cli('market-resource', ['market', 'search', '--subject', 'resource']),
      collection: cli('market-collection', ['market', 'search', '--subject', 'collection']),
    };
    for (const status of ['all', 'online', 'offline'])
      cli(`exhibit-list-${status}`, ['exhibit', 'list', '--node', String(nodeId), '--status', status]);
    f.exhibits = {};
    for (const kind of ['image', 'collection']) {
      const state = await prepareExhibitSource(context, kind, f.prerequisites[kind]);
      f.exhibits[kind] = state;
      context.persist();
      cli(`${kind}-market-show`, ['market', 'show', state.resourceId]);
      await exerciseExhibit(context, state, nodeId);
      const prefix = kind === 'image' ? [] : ['collection'];
      context.cli(
        `${kind}-source-restore`,
        [...prefix, 'offline', '--resource', `id:${state.resourceId}`, '--yes'],
        state.work,
        { format: kind === 'collection' ? 'text' : 'json' },
      );
      state.restored = await context.read(`${kind}-source-restored`, () =>
        context.sdk.Resource.info({
          resourceIdOrName: state.resourceId,
          isLoadPolicyInfo: 1,
          isLoadLatestVersionInfo: 1,
        }),
      );
      context.persist();
    }
    f.nodeAfter = await context.read('node-after', () => context.sdk.Node.details({ nodeId }));
    const final = await inventory('old-exhibits-after');
    f.finalOriginalExhibits = final.filter((item) =>
      f.originalExhibits.some((old) => old.presentableId === item.presentableId),
    );
    f.pending = cli('exhibit-recover', ['exhibit', 'recover']);
    cli('node-recover', ['node', 'recover']);
    o.finishedAt = new Date().toISOString();
    o.cleanup =
      'Two new offline exhibits and contracts retained; same-run resource shelves restored; original node/theme/exhibit identity-state unchanged; owned isolated workspaces retained.';
    context.persist();
    cases = exhibitLifecycleCases.map((leaf) => evaluateExhibitLifecycle(leaf.id, o));
  } catch (error) {
    cases = lifecycleFailure(exhibitLifecycleCases, error, context?.observations);
  }
  if (context) writeSuiteCases(cases, env.FREELOG_TEST_SUITE_REPORT);
  return {
    cases,
    exitCode: cases.some((c) => c.status === 'FAIL') ? 1 : cases.some((c) => c.status !== 'PASS') ? 3 : 0,
  };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await runExhibitLifecycle();
    console.log(JSON.stringify(result.cases.map(({ id, status }) => ({ id, status }))));
    process.exitCode = result.exitCode;
  } catch {
    console.error('Exhibit lifecycle evidence could not be persisted; details withheld.');
    process.exitCode = 1;
  }
}
