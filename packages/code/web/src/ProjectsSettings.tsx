// omac — Settings › Projects (#1517, #1663): one line per project, its name (the one shown everywhere) and its folder,
// its code repos folded under it (projectGroups.ts), their number on the line; a repo no project holds stays a line,
// marked as a repo. A line opens the project's page (Projects.tsx, ProjectDetail), a repo its own page when it has one.
import { Skeleton } from '@omac/cockpit/web/Skeleton.tsx';
import { useEffect, useState } from 'react';
import { BotAvatar } from '@omac/cockpit/web/BotAvatar.tsx';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { t, tn } from '@omac/cockpit/web/i18n.ts';
import { projectColor } from '@omac/cockpit/web/model.ts';
import { ServiceLogo } from '@omac/cockpit/web/ServiceLogo.tsx';
import { loadSettings, settings } from '@omac/cockpit/web/settings.ts';
import { shortPath, useSettingsData } from '@omac/cockpit/web/SettingsParts.tsx';
import { useSelector } from '@omac/cockpit/web/store.ts';
import { openProject, openProjects } from '@omac/cockpit/web/ui.ts';
import { projectGroups } from './projectGroups.ts';
import './ProjectsSettings.css';

export type RepoLine = { role: string; where: string; github: boolean; main: boolean; missing: boolean; opens: string };
export type ProjectLine = { label: string; folder: string; repo: boolean; bot: string; repos: RepoLine[] };

// A project's repos under its line: the GitHub mark when it has a GitHub remote, its role, its owner/repo or its folder.
export function RepoRows({ repos, onOpen }: { repos: RepoLine[]; onOpen: (label: string) => void }) {
  return (
    <ul className="project-repos">
      {repos.map((repo) => (
        <li key={`${repo.role}:${repo.where}`}>
          <button type="button" className="project-repo" onClick={() => onOpen(repo.opens)}>
            {repo.github ? <ServiceLogo service="github" size={16} className="project-repo-mark" /> : <Glyph name="branch" />}
            <b>{repo.role}</b>
            <code>{repo.where}</code>
            {repo.main ? <span className="project-badge repo">{t('resources.card.main')}</span> : null}
            {repo.missing ? <span className="project-badge warn">{t('resources.card.missing')}</span> : null}
          </button>
        </li>
      ))}
    </ul>
  );
}

function ProjectRow({ project, onOpen }: { project: ProjectLine; onOpen: (label: string) => void }) {
  const [open, setOpen] = useState(false);
  const count = project.repos.length;
  return (
    <li className={open ? 'open' : undefined}>
      <div className="projects-settings-line">
        <button type="button" className="projects-settings-row" onClick={() => onOpen(project.label)}>
          <BotAvatar name={project.label} state="available" color={projectColor(project.label)} size={28} />
          <span className="projects-settings-name"><b>{project.label}</b><code>{project.folder}</code></span>
          {project.bot ? <span className="metier-mark">{project.bot}</span> : null}
          {project.repo ? <span className="project-badge repo" title={t('projects.lone_repo.hint')}>{t('projects.lone_repo')}</span> : null}
        </button>
        {count ? (
          <button type="button" className="projects-settings-count" aria-expanded={open} aria-label={tn('projects.repos.toggle', count)} onClick={() => setOpen(!open)}>
            <ServiceLogo service="github" size={14} />
            {tn('projects.repos.count', count)}
            <Glyph name="chevron" />
          </button>
        ) : project.repo ? null : <span className="projects-settings-count none">{t('projects.repos.none')}</span>}
      </div>
      {open && count ? <RepoRows repos={project.repos} onOpen={onOpen} /> : null}
    </li>
  );
}

export function ProjectsSettingsView({ projects, onOpen, onNew }: { projects: ProjectLine[] | null; onOpen: (label: string) => void; onNew: () => void }) {
  return (
    <div className="projects-settings">
      <div className="projects-settings-head">
        <p className="hint">{t('settings.projects.note')}</p>
        <Button tone="ghost" onClick={onNew}><Glyph name="plus" />{t('settings.new_project')}</Button>
      </div>
      {projects === null ? <Skeleton label={t('loader.projects')} rows={3} /> : projects.length ? (
        <ul className="projects-settings-list">
          {projects.map((project) => <ProjectRow key={project.label} project={project} onOpen={onOpen} />)}
        </ul>
      ) : <div className="none">{t('settings.projects.empty')}</div>}
    </div>
  );
}

// The lines of the projects settings.projects lists: each project with its repos, a repo no project holds as its own.
export function projectLines(projects: Record<string, any>[], short: (path: string) => string): ProjectLine[] {
  return projectGroups(projects).map(({ project, repos, loneRepo }) => ({
    label: String(project.label), folder: short(String(project.path)), repo: loneRepo, bot: String(project.bot_metier || ''),
    repos: repos.map((repo) => ({ role: repo.role, where: repo.github || short(repo.path), github: !!repo.github, main: repo.main, missing: repo.missing, opens: repo.label || String(project.label) })),
  }));
}

export function ProjectsSettings() {
  const projects = useSelector(settings, (state) => state.projects);
  const data = useSettingsData();
  useEffect(() => void loadSettings(), []);
  const lines = projects ? projectLines(projects, (path) => shortPath(data, path)) : null;
  return <ProjectsSettingsView projects={lines} onOpen={(label) => openProject(label)} onNew={() => openProjects('newproject')} />;
}
