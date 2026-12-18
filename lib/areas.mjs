// Every thing Marshal shows belongs to one area. The area is its tag in the console and in the vault, decides where it is
// grouped, and decides who may see it: a person Marshal is shared with sees only the areas they were given.

export const AREAS = [
  { id: 'work', label: 'Projects' },
  { id: 'home', label: 'Home' },
  { id: 'money', label: 'Money' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'mail', label: 'Mail', private: true },
  { id: 'career', label: 'Career', private: true },
  { id: 'health', label: 'Health', private: true },
  { id: 'coach', label: 'Coach', private: true },
];
export const AREA_IDS = AREAS.map((a) => a.id);
// What "Household" means when he shares Marshal: the work side and the household's life, none of his private areas.
export const HOUSEHOLD = ['work', 'home', 'money', 'calendar'];
// Only the owner: Marshal's own alerts, the chief, settings and sharing.
export const SYSTEM = 'system';

const QUESTION = { projects: 'work', money: 'money', career: 'career', home: 'home', health: 'health', family: 'home', time: 'coach' };
export const questionArea = (q) => QUESTION[q?.area] || 'work';

// An item, or a reminder Marshal added, by where it came from. One Marshal cannot place stays with the owner.
const SOURCE = { mail: 'mail', money: 'money', career: 'career', deadlines: 'home', coach: 'coach', health: 'health' };
export const itemArea = (i) => (AREA_IDS.includes(i?.area) ? i.area : SOURCE[i?.source] || SYSTEM);
export const writeArea = (w) => SOURCE[w?.by] || SYSTEM;

// A waiting item by its key: project work, a life item, a planner question, or one of Marshal's own alerts.
export function waitingArea(w, life = { items: [], questions: [] }) {
  const [kind, id] = String(w?.key || '').split(/:(.*)/s);
  if (kind === 'life') return id === 'private' ? 'money' : itemArea(life.items.find((i) => i.id === id));
  if (kind === 'ask') return questionArea(life.questions.find((q) => q.id === id));
  if (kind === 'money') return 'money';
  if (['pr', 'merge', 'pipe', 'hold', 'draft', 'run', 'plan', 'inbox', 'skip', 'tidy'].includes(kind)) return 'work';
  return SYSTEM;
}

export const reportArea = (id) => (id === 'career' ? 'career' : 'money');
