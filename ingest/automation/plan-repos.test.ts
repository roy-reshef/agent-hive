/**
 * Plan repositories tests
 *
 * WHY: AgentHive clones and makes worktrees from this list, so a line it
 * cannot read, a path out of the work folder or a strange URL must be
 * refused with a reason. AgentHive runs the check commands, so a check must
 * name a repository of the plan. A clone, a new repository, a check or an open
 * question must wait for you.
 */

import { describe, expect, it } from 'vitest';
import { checkPlanRepos, needsApproval, parsePlanChecks, parsePlanRepos, readPlan, PLAN_CHECKS_FORMAT, PLAN_REPOS_FORMAT } from './plan-repos.js';

const plan = (list: string) => `# Plan\n\n1. Do it.\n\n## Repositories\n${list}\n\n## Notes\nnone\n`;

describe('parsePlanRepos', () => {
  it('reads repositories that are there, to clone and new, up to the next heading', () => {
    expect(parsePlanRepos(plan('- app\n- `team/api`: clone git@github.com:org/api.git\n* tools: new'))).toEqual([
      { path: 'app', kind: 'existing', url: '' },
      { path: 'team/api', kind: 'clone', url: 'git@github.com:org/api.git' },
      { path: 'tools', kind: 'new', url: '' },
    ]);
  });

  it('needs the section, at least one line, and lines it can read', () => {
    expect(parsePlanRepos('# Plan')).toEqual({ error: 'The plan has no "Repositories" section' });
    expect(parsePlanRepos(plan(''))).toEqual({ error: 'The Repositories list of the plan is empty' });
    expect(parsePlanRepos(plan('- app (the web app)'))).toHaveProperty('error', expect.stringContaining('cannot read'));
  });

  it('refuses paths out of the work folder, twice the same path, and other URLs', () => {
    for (const bad of ['- ../etc', '- /etc', '- a/b/c', '- app: clone file:///etc', '- app: clone -uhttps://x']) {
      expect(parsePlanRepos(plan(bad)), bad).toHaveProperty('error');
    }
    expect(parsePlanRepos(plan('- app\n- app'))).toEqual({ error: 'app is twice in the Repositories list' });
    expect(parsePlanRepos(plan(Array.from({ length: 11 }, (_, i) => `- r${i}`).join('\n')))).toHaveProperty('error');
  });
});

describe('checkPlanRepos', () => {
  it('needs a repository that is there in the work folder, and one to clone or make not there', () => {
    const known = ['app', 'team/api'];
    expect(checkPlanRepos([{ path: 'app', kind: 'existing', url: '' }], known)).toBeNull();
    expect(checkPlanRepos([{ path: 'web', kind: 'existing', url: '' }], known)).toContain('web: clone <URL>');
    expect(checkPlanRepos([{ path: 'app', kind: 'new', url: '' }], known)).toContain('in the work folder already');
  });
});

describe('parsePlanChecks', () => {
  it('reads one command for each repository, and none when the section is missing', () => {
    expect(parsePlanChecks('## Repositories\n- app\n## Checks\n- app: `make check`\n- team/api: pnpm test -- --run\n', ['app', 'team/api']))
      .toEqual([{ path: 'app', command: 'make check' }, { path: 'team/api', command: 'pnpm test -- --run' }]);
    expect(parsePlanChecks('## Repositories\n- app', ['app'])).toEqual([]);
  });

  it('refuses a repository out of the plan, twice the same one, a line it cannot read, and a long command', () => {
    expect(parsePlanChecks('## Checks\n- web: make', ['app'])).toHaveProperty('error', expect.stringContaining('not in the Repositories list'));
    expect(parsePlanChecks('## Checks\n- app: a\n- app: b', ['app'])).toHaveProperty('error', expect.stringContaining('twice'));
    expect(parsePlanChecks('## Checks\nrun make', ['app'])).toHaveProperty('error', expect.stringContaining('cannot read'));
    expect(parsePlanChecks(`## Checks\n- app: ${'x'.repeat(301)}`, ['app'])).toHaveProperty('error');
  });
});

describe('readPlan', () => {
  it('gives the repositories, the checks and the number of open questions', () => {
    const text = plan('- app') + '## Open questions\n1. Which color? Recommendation: blue\n2. Which size?\n\n## Checks\n- app: make check\n';
    expect(readPlan(text, ['app'])).toEqual({
      repos: [{ path: 'app', kind: 'existing', url: '' }], checks: [{ path: 'app', command: 'make check' }], questions: 2,
    });
  });

  it('gives the reason with the format of both lists', () => {
    for (const refused of [readPlan(plan('- web'), ['app']), readPlan(plan('- app') + '## Checks\n- web: x', ['app'])]) {
      expect(refused).toHaveProperty('error', expect.stringContaining(PLAN_REPOS_FORMAT));
      expect(refused).toHaveProperty('error', expect.stringContaining(PLAN_CHECKS_FORMAT));
    }
  });
});

describe('needsApproval', () => {
  const parts = (kinds: string[], checks = 0, questions = 0) => ({
    repos: kinds.map((kind) => ({ kind: kind as 'existing' })), checks: Array.from({ length: checks }), questions,
  });

  it('waits for you when the setting is on, or for a clone, a new repository, a check or an open question', () => {
    expect(needsApproval(false, parts(['existing']))).toBe(false);
    expect(needsApproval(true, parts(['existing']))).toBe(true);
    expect(needsApproval(false, parts(['existing', 'clone']))).toBe(true);
    expect(needsApproval(false, parts(['new']))).toBe(true);
    expect(needsApproval(false, parts(['existing'], 1))).toBe(true);
    expect(needsApproval(false, parts(['existing'], 0, 1))).toBe(true);
  });
});
