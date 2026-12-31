/**
 * Plan repositories tests
 *
 * WHY: AgentHive clones and makes worktrees from this list, so a line it
 * cannot read, a path out of the work folder or a strange URL must be
 * refused with a reason, and a clone or a new repository must wait for you.
 */

import { describe, expect, it } from 'vitest';
import { checkPlanRepos, needsApproval, parsePlanRepos, planRepos, PLAN_REPOS_FORMAT } from './plan-repos.js';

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

describe('planRepos', () => {
  it('gives the repositories, or the reason with the format of the list', () => {
    expect(planRepos(plan('- app'), ['app'])).toEqual([{ path: 'app', kind: 'existing', url: '' }]);
    const refused = planRepos(plan('- web'), ['app']);
    expect(refused).toHaveProperty('error', expect.stringContaining(PLAN_REPOS_FORMAT));
  });
});

describe('needsApproval', () => {
  it('waits for you when the setting is on, or for any clone or new repository', () => {
    expect(needsApproval(false, [{ kind: 'existing' }])).toBe(false);
    expect(needsApproval(true, [{ kind: 'existing' }])).toBe(true);
    expect(needsApproval(false, [{ kind: 'existing' }, { kind: 'clone' }])).toBe(true);
    expect(needsApproval(false, [{ kind: 'new' }])).toBe(true);
  });
});
