// The lessons of a project (#1131): short sentences its agents learned, accepted by the user (core/lessons.ts).
export type LessonState = 'proposed' | 'active' | 'archived' | 'refused';
// repo: the role of the repo it was kept at, '' for the project itself (projectLessons, #1906).
export type Lesson = { id: number; root: string; text: string; source: string; number: number | null; state: LessonState; at: number; lastInjectedAt: number | null; injections: number; repo?: string };
// A proposed lesson as To do shows it: with its project (proposedLessons).
export type ProposedLesson = Lesson & { project: string };
export type LessonAction = 'accept' | 'refuse' | 'archive' | 'restore';
