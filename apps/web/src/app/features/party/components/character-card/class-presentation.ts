const classes = new Map([
  ['fighter', { label: 'Guerrero', emblem: 'fighter' }],
  ['cleric', { label: 'Clérigo', emblem: 'cleric' }],
  ['wizard', { label: 'Mago', emblem: 'wizard' }],
]);

export function classPresentation(classId: string) {
  return classes.get(classId) ?? { label: 'Clase desconocida', emblem: 'unknown' };
}
