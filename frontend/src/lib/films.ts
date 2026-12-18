export const films = [
  { id: 'og', title: 'They Call Him OG', heading: 'They Call Him', subtitle: 'OG' },
  { id: 'rrr', title: 'RRR', heading: 'RRR', subtitle: 'Rise · Roar · Revolt' },
  { id: 'kalki', title: 'Kalki 2898 AD', heading: 'Kalki', subtitle: '2898 AD' },
  { id: 'baahubali', title: 'Baahubali 2: The Conclusion', heading: 'Baahubali 2', subtitle: 'The Conclusion' },
  { id: 'pushpa', title: 'Pushpa 2: The Rule', heading: 'Pushpa 2', subtitle: 'The Rule' },
] as const;

export type FilmTitle = (typeof films)[number]['title'];

export function filmFor(title: string) {
  return films.find(film => film.title === title);
}
