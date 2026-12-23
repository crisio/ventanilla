// Entrada en JavaScript simple para poder avisar con claridad si Node es muy viejo.
if (process.features.typescript) await import('./src/main.ts');
else {
  console.error(`El puente necesita Node 22.18 o más nuevo; este equipo tiene ${process.version}. Instale la versión LTS actual.`);
  process.exitCode = 1;
}
