# C2 · Quinta migración y verificación manual en Windows

**Procedimiento futuro para Darío, después de revisar y fusionar C2 en `main`.** La [guía histórica de C1](campaign-runs.md) aplicaba la cuarta migración. Esta guía parte de cuatro migraciones terminadas. Durante el desarrollo de C2.3 está prohibido conectar con `rpg_web`, incluso para leer. En la rama, el [ensayo](#ensayo-en-la-rama) sustituye ese destino por un origen temporal C1.

Detén API, Angular, procesos en modo watch, Prisma Studio y escritores en sus terminales. Cierra también clientes SQL y mantén PostgreSQL nativo en marcha. Impide que otros clientes abran conexiones durante la ventana. Reserva dos terminales **nuevas** con la misma cuenta Windows. En la terminal 1, desde la raíz, ejecuta del 1 al 7 en orden. Usa la terminal 2 para el 8. Regresa a la primera para el 9. Copia cada bloque completo, incluidos `. {` y `}`, y espera su salida. **Cualquier error interrumpe el procedimiento.** Conserva las sesiones y consulta [Diagnóstico](#diagnóstico).

## 1. Terminal 1 · Revisión y copia de instalación

Usa Windows PowerShell 5.1 o PowerShell 7. Introduce el SHA completo revisado después de la fusión. El entorno de referencia usa fnm con Node 24.24.0 y npm 11.21.3. Si la versión efectiva difiere, identifica los ejecutables y concilia la diferencia sin actualizar herramientas automáticamente.

```powershell
. {
  $ErrorActionPreference = 'Stop'
  $utf8 = [Text.UTF8Encoding]::new($false)
  [Console]::OutputEncoding = $utf8
  $OutputEncoding = $utf8
  $repo = (Get-Location).Path
  function Assert-C2Exit {
    if ($LASTEXITCODE -ne 0) { throw "Falló el comando nativo ($LASTEXITCODE)." }
  }
  function Get-C2Digest([string]$Path) {
    (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
  }
  function Save-C2Text([string]$Path, [string]$Value) {
    if (Test-Path -LiteralPath $Path) { throw "Ya existe $Path." }
    [IO.File]::WriteAllText($Path, $Value, $utf8)
  }
  function Assert-C2Revision {
    $branch = git -C $repo branch --show-current
    Assert-C2Exit
    $head = git -C $repo rev-parse HEAD
    Assert-C2Exit
    $changes = git -C $repo status --porcelain --untracked-files=all
    Assert-C2Exit
    if ($branch -cne 'main' -or $changes -or $reviewed -cnotmatch '^[a-f0-9]{40}$' -or $head -cne $reviewed) {
      throw 'Detente y revisa la rama, el SHA y el estado del árbol.'
    }
  }
  git status --short --branch
  Assert-C2Exit
  git log -1 --format="%H %s"
  Assert-C2Exit
  $reviewed = Read-Host 'SHA completo de main revisado tras la fusión'
  Assert-C2Revision
  $nodeDir = Join-Path $env:APPDATA 'fnm\node-versions\v24.24.0\installation'
  if (!(Test-Path -LiteralPath (Join-Path $nodeDir 'node.exe'))) { throw 'Comprueba la instalación de fnm.' }
  $env:Path = "$nodeDir;$env:Path"
  Get-Command node.exe,npm.cmd | Select-Object Name,Source
  $nodeVersion = node.exe --version
  Assert-C2Exit
  $npmVersion = npm.cmd --version
  Assert-C2Exit
  $ignore = npm.cmd config get ignore-scripts
  Assert-C2Exit
  if ($nodeVersion -cne 'v24.24.0' -or $npmVersion -cne '11.21.3' -or $ignore -cne 'false') {
    throw 'Comprueba Node, npm y los hooks.'
  }
  $env:Path = "$env:ProgramFiles\PostgreSQL\17\bin;$env:Path"
  foreach ($tool in 'psql','pg_dump','pg_restore','createdb','dropdb') {
    $v = & "$tool.exe" --version
    Assert-C2Exit
    if ($v -notmatch ' 17\.12\b') { throw "Revisa la versión de $tool." }
    Write-Host $v
  }
  if (Get-ChildItem Env: | Where-Object Name -Match '^(PG|POSTGRES_|DATABASE_URL|SHADOW_DATABASE_URL|NODE_OPTIONS|NODE_ENV|API_PORT|DEV_USERNAME)') {
    throw 'Hay variables heredadas. Revisa sus orígenes y abre una sesión dedicada.'
  }
  $tag = [guid]::NewGuid().ToString('N')
  $vault = Join-Path $env:LOCALAPPDATA "RPG-C2-$tag"
  $work = Join-Path $env:LOCALAPPDATA "RPG-C2-stage-$tag"
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  foreach ($dir in $vault,$work) {
    if ($dir -match '\\OneDrive[^\\]*\\|\\Temp\\' -or (Test-Path -LiteralPath $dir)) { throw 'Carpeta inadecuada.' }
    New-Item -ItemType Directory -Path $dir | Out-Null
    icacls.exe $dir /inheritance:r /grant:r "*$($sid):(OI)(CI)F"
    Assert-C2Exit
  }
  $sources = Join-Path $vault 'sources.json'
  $copyScript = @'
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import {join, dirname} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const [repo,work,index,mode] = process.argv.slice(2);
const files = execFileSync('git',['-C',repo,'ls-files','-z'],{encoding:'utf8'}).split('\0').filter(Boolean).sort();
const digest = p => createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const rows = files.map(f => {
  assert(!/(^|\/)(\.env(?!\.example$)|node_modules|\.git|dist|coverage)(\/|$|\.)/i.test(f));
  const src = join(repo,f), dst = join(work,f);
  assert(fs.lstatSync(src).isFile());
  if (mode === 'copy') {
    fs.mkdirSync(dirname(dst),{recursive:true});
    fs.copyFileSync(src,dst,fs.constants.COPYFILE_EXCL);
  }
  const hash = digest(src);
  assert.equal(digest(dst),hash,f);
  return [f,hash];
});
assert(!fs.existsSync(join(work,'.env')));
const data = JSON.stringify(rows);
if (mode === 'copy') fs.writeFileSync(index,data,{flag:'wx'});
else assert.equal(fs.readFileSync(index,'utf8') === data,true);
console.log('Fuentes verificadas', rows.length);
'@
  function Assert-C2Sources {
    Assert-C2Revision
    if ((Get-Location).Path -cne $work -or (Get-C2Digest $sources) -cne $sourceHash) { throw 'Copia distinta.' }
    $copyScript | node.exe --input-type=module - $repo $work $sources verify
    Assert-C2Exit
  }
  $copyScript | node.exe --input-type=module - $repo $work $sources copy
  Assert-C2Exit
  $sourceHash = Get-C2Digest $sources
  Set-Location -LiteralPath $work
  Assert-C2Sources
  npm.cmd ci --prefer-offline --no-fund --no-audit
  Assert-C2Exit
  $nested = npm.cmd exec --offline --workspace @rpg/api --call="npm --version"
  Assert-C2Exit
  if ($nested -cne $npmVersion) { throw 'El npm anidado es distinto.' }
  Write-Host "Node $nodeVersion, npm $npmVersion, npm en API $nested"
  npm.cmd run prisma -w @rpg/api -- -v
  Assert-C2Exit
  npm.cmd ls prisma @prisma/client @prisma/adapter-pg -w @rpg/api --depth=0
  Assert-C2Exit
  npm.cmd run db:generate
  Assert-C2Exit
  npm.cmd run db:validate
  Assert-C2Exit
  $folders = @(Get-ChildItem -LiteralPath 'apps/api/prisma/migrations' -Directory | Sort-Object Name)
  $fifth = '20261230150000_add_narrative_graph'
  if ($folders.Count -ne 5 -or $folders[4].Name -cne $fifth) { throw 'Lista de migraciones inesperada.' }
  $checksums = foreach ($migration in $folders) {
    $sqlFile = Join-Path $migration.FullName 'migration.sql'
    $bytes = [IO.File]::ReadAllBytes($sqlFile)
    if ($bytes -contains 13 -or $bytes[-1] -ne 10 -or $bytes[0] -eq 239) { throw "Revisa LF y BOM en $sqlFile." }
    Get-C2Digest $sqlFile
  }
  if ($checksums[4] -cne 'fa5f41ff198e3c6c48abf7e7f6db721a85f4c8e807672a64c582e7ec9b9eb00a') {
    throw 'Ha cambiado la quinta migración.'
  }
  Save-C2Text (Join-Path $vault 'migration-hashes.txt') ($checksums -join [char]10)
  Get-Content -Encoding utf8 -LiteralPath (Join-Path $folders[4].FullName 'migration.sql')
  Assert-C2Sources
  Write-Host "Carpeta privada $vault"
}
```

Confirma las tres versiones Prisma **7.10.0**. Revisa el SQL completo, en particular `BEGIN` y `COMMIT`, las dos columnas opcionales sin valor predeterminado, la tabla, índices, FK y trigger. Espera 3.835 bytes, 81 LF y ausencia de escrituras sobre filas C1. La copia de instalación conserva los bytes revisados y excluye credenciales y artefactos ignorados. Los scripts siguientes se ejecutan en esa copia. Mantén la terminal 1 en `$work`.

## 2. Terminal 1 · Destino y autorización de lectura

La referencia de C1 verificada en C2.2 identifica `rpg_web` con OID **16390**, propietario `rpg_local` y mantenimiento en `postgres`, OID **5**, propietario `postgres`. Si has restaurado, cambiado de servidor o actualizado PostgreSQL, detente y concilia los identificadores. Mantén al resto de clientes desconectados. El rol de desarrollo necesita permiso de creación de bases para el ensayo.

La copia aislada carece de `.env`. Introduce la contraseña en el indicador protegido. La API y Prisma usan las mismas variables `POSTGRES_*` del proceso. Solo los clientes nativos reciben `PGPASSWORD` durante su ejecución. Evita transcripciones, herramientas que vuelquen el entorno y terminales compartidas. Al acabar, cierra las sesiones dedicadas.

```powershell
. {
  $sourceName = 'rpg_web'
  $sourceOid = 16390
  $trial = "rpg_c2_verify_$tag"
  $trialOid = $null
  $env:NODE_ENV = 'development'
  $env:POSTGRES_HOST = '127.0.0.1'
  $env:POSTGRES_PORT = '5432'
  $env:POSTGRES_USER = 'rpg_local'
  $env:POSTGRES_DB = $sourceName
  $env:DEV_USERNAME = 'dev_player'
  $env:API_PORT = '3000'
  $password = Read-Host 'Contraseña local de rpg_local' -AsSecureString
  $env:POSTGRES_PASSWORD = [Net.NetworkCredential]::new('', $password).Password
  $password.Dispose()
  function Assert-C2Environment([string]$Database) {
    if ($Database -cnotin @($sourceName,$trial,'postgres') -or $env:POSTGRES_DB -cne $Database -or
        $sourceName -cne 'rpg_web' -or $sourceOid -ne 16390 -or $trial -cne "rpg_c2_verify_$tag" -or
        $env:POSTGRES_USER -cne 'rpg_local' -or $env:POSTGRES_HOST -cne '127.0.0.1' -or
        $env:POSTGRES_PORT -cne '5432' -or !$env:POSTGRES_PASSWORD -or
        $env:NODE_ENV -cne 'development' -or $env:DEV_USERNAME -cne 'dev_player' -or
        (Get-Location).Path -cne $work -or (Test-Path -LiteralPath '.env') -or
        (Get-ChildItem Env: | Where-Object Name -Match '^(PG|DATABASE_URL|SHADOW_DATABASE_URL|NODE_OPTIONS)')) {
      throw 'Destino o entorno no autorizado.'
    }
  }
  function Invoke-C2Pg([string]$Tool, [string[]]$Parameters) {
    Assert-C2Environment $env:POSTGRES_DB
    try {
      $env:PGPASSWORD = $env:POSTGRES_PASSWORD
      & $Tool @Parameters
      Assert-C2Exit
    } finally {
      Remove-Item -LiteralPath Env:PGPASSWORD -ErrorAction SilentlyContinue
    }
  }
  $pg = @('-w','-h','127.0.0.1','-p','5432','-U','rpg_local')
  function Read-C2Sql([string]$Query) {
    Invoke-C2Pg 'psql.exe' ($pg + @('-X','-qAt','-v','ON_ERROR_STOP=1','-d',$env:POSTGRES_DB,'-c',
      "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; $Query; COMMIT;"))
  }
  function Assert-C2Target([string]$Database) {
    $env:POSTGRES_DB = $Database
    Assert-C2Environment $Database
    $expectedOid = $sourceOid
    $owner = 'rpg_local'
    if ($Database -ceq $trial) { $expectedOid = $trialOid }
    if ($Database -ceq 'postgres') { $expectedOid = 5; $owner = 'postgres' }
    if (!$expectedOid) { throw 'Falta el OID reservado.' }
    @'
import {loadRootEnv, getDatabaseUrl, assertLocalDevelopment} from './apps/api/src/database/database-config.ts';
loadRootEnv();
assertLocalDevelopment();
const u = new URL(getDatabaseUrl());
if (u.hostname !== '127.0.0.1' || u.port !== '5432' || u.username !== 'rpg_local' ||
    u.pathname !== '/' + process.argv[2] || u.search || u.hash) process.exit(1);
'@ | node.exe --input-type=module - $Database
    Assert-C2Exit
    $who = Read-C2Sql @'
SELECT current_database(), oid, pg_get_userbyid(datdba), current_user, current_schema(),
       host(inet_server_addr()), inet_server_port(), current_setting('server_version')
FROM pg_catalog.pg_database WHERE datname=current_database()
'@
    if ($who -cne "$Database|$expectedOid|$owner|rpg_local|public|127.0.0.1|5432|17.12") {
      throw 'La identidad PostgreSQL efectiva es distinta.'
    }
    if ($Database -cne 'postgres') {
      $other = Read-C2Sql 'SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()'
      if ($other -cne '0') { throw 'Quedan sesiones adicionales. Detente e identifica sus propietarios.' }
    }
    [IO.File]::AppendAllText((Join-Path $vault 'identity.log'),"$(Get-Date -Format o) $who" + [char]10,$utf8)
    Write-Host $who
  }
  function Assert-C2History([string]$Database, [int]$Count) {
    Assert-C2Target $Database
    $rows = @(Read-C2Sql @'
SELECT migration_name, checksum, finished_at IS NOT NULL AND rolled_back_at IS NULL
FROM public._prisma_migrations ORDER BY migration_name
'@)
    if ($rows.Count -ne $Count) { throw 'Número de migraciones inesperado.' }
    for ($i=0; $i -lt $Count; $i++) {
      if ($rows[$i] -cne "$($folders[$i].Name)|$($checksums[$i])|t") {
        throw 'Migración modificada, incompleta o revertida.'
      }
      Write-Host $rows[$i]
    }
    if ($Count -eq 4) {
      $objects = Read-C2Sql @'
SELECT to_regclass('public.campaign_decisions') IS NULL
 AND to_regprocedure('public.reject_campaign_decisions_mutation()') IS NULL
 AND NOT EXISTS (SELECT FROM information_schema.columns WHERE table_schema='public'
   AND table_name='campaign_runs' AND column_name IN ('current_node_id','narrative_state'))
 AND NOT EXISTS (SELECT FROM pg_constraint WHERE connamespace='public'::regnamespace
   AND (conname='campaign_runs_narrative_pair_check' OR starts_with(conname,'campaign_decisions')))
'@
      if ($objects -cne 't') { throw 'Ya hay objetos de C2.' }
    }
  }
  Assert-C2Sources
  Assert-C2History $sourceName 4
}
```

El campo final de cada una de las cuatro filas debe ser `t`. El verificador `pre` del siguiente bloque comprueba también tablas, índices, funciones, triggers y actividad. La configuración de Prisma CLI, PrismaPg y el verificador procede de [database-config.ts](../apps/api/src/database/database-config.ts). No hay base de sombra en este flujo.

## 3. Terminal 1 · Referencia previa y respaldo nuevo

Las 21 filas del cierre original de C1 son un antecedente. La referencia posterior autorizada contiene **32 filas**. Los recuentos en orden son 1 usuario, 2 grupos, 4 personajes, 11 aventuras, 12 combates, 1 recompensa y 1 partida histórica. Hay 31 filas al proyectar 7C. Esta proyección conserva los grupos y personajes posteriores a 7C. La partida histórica está activa en v0 y hay un entrenamiento en v0. Si algo difiere, detente antes de escribir en PostgreSQL y pide a Darío conciliar la actividad y las huellas.

```powershell
. {
  $expected7 = '5fc507e22b4ab5ad5e0948d58a065cba742c3145707cf3ce35610edd529e58ac'
  $expected1 = '5f4a79a38ccf0c7e0803725679c5a8ee7cb4a7c021a29994e7d35fd30cd03b7f'
  $expected2 = 'c7d12d75c06eb9b08e0ceeb116b2c06126923476a99ca9a44fb401f49dbb786c'
  $reference = Join-Path $vault 'pre.json'
  $activityPath = Join-Path $vault 'activity.json'
  $dump = Join-Path $vault 'pre.dump'
  $toc = Join-Path $vault 'inventory.txt'
  function Save-C2Manifest([string]$Database, [string]$Mode, [string]$Name, [string]$Against) {
    Assert-C2Target $Database
    $params = @($Mode,$Database)
    if ($Against) { $params += $Against }
    $raw = & .\node_modules\.bin\tsx.cmd .\apps\api\prisma\campaign-integrity.ts @params
    Assert-C2Exit
    Save-C2Text (Join-Path $vault $Name) ([string]$raw)
    $snapshot = $raw | ConvertFrom-Json
    $id = $snapshot.identity
    $oid = if ($Database -ceq $sourceName) { $sourceOid } else { $trialOid }
    if ($id.database -cne $Database -or $id.oid -ne $oid -or $id.owner -cne 'rpg_local' -or
        $id.username -cne 'rpg_local' -or $id.server -cne '127.0.0.1' -or $id.port -ne 5432 -or
        $id.schema -cne 'public' -or $id.postgres -cne '17.12' -or $snapshot.mode -cne $Mode) {
      throw 'Manifiesto de otro destino o fase.'
    }
    if ($Mode -cne 'full') {
      $counts = foreach ($table in 'users','parties','characters','adventure_runs','combats','adventure_rewards','campaign_runs') {
        $snapshot.c1.tables.$table.count
      }
      Write-Host "7C $($snapshot.historical.sha256) C1 $($snapshot.c1.sha256)"
      if ($snapshot.historical.sha256 -cne $expected7 -or $snapshot.c1.sha256 -cne $expected1 -or
          ($counts -join ',') -cne '1,2,4,11,12,1,1') { throw 'Concilia los datos con Darío.' }
    }
    if ($Mode -cne 'pre') {
      Write-Host "C2 $($snapshot.complete.sha256)"
      if ($snapshot.complete.sha256 -cne $expected2 -or $snapshot.complete.tables.campaign_decisions.count -ne 0) {
        throw 'Difiere la huella de ocho tablas o existen decisiones.'
      }
    }
    return $snapshot
  }
  function Read-C2Activity {
    Read-C2Sql @'
SELECT jsonb_build_object('owner',u.id,'classic',p.id,'games',COALESCE((
  SELECT jsonb_agg(jsonb_build_object('id',r.id,'status',r.status,'version',r.version,
         'edition',r.content_version,'group',g.id,'hero',c.id) ORDER BY r.created_at DESC,r.id DESC)
  FROM public.campaign_runs r JOIN public.parties g ON g.campaign_run_id=r.id AND g.user_id=u.id
  LEFT JOIN public.characters c ON c.party_id=g.id AND c.is_protagonist WHERE r.user_id=u.id
),'[]'::jsonb))
FROM public.users u JOIN public.parties p ON p.user_id=u.id AND p.campaign_run_id IS NULL
WHERE u.username='dev_player'
'@
  }
  function Assert-C2Inventory([string]$Archive, [string]$ListFile) {
    $items = & pg_restore.exe --list $Archive
    Assert-C2Exit
    Save-C2Text $ListFile ($items -join [char]10)
    foreach ($table in '_prisma_migrations','users','parties','characters','adventure_runs','combats','adventure_rewards','campaign_runs') {
      foreach ($type in 'TABLE','TABLE DATA') {
        if (@($items -cmatch " $type public $table ").Count -ne 1) { throw "Falta $type de $table." }
      }
    }
    if ($items -match 'campaign_decisions' -or @($items -cmatch ' TABLE DATA ').Count -ne 8) {
      throw 'Respaldo de otra fase.'
    }
  }
  Assert-C2History $sourceName 4
  $before = Save-C2Manifest $sourceName pre 'pre.json'
  $activity = Read-C2Activity
  $account = $activity | ConvertFrom-Json
  $account | Add-Member -NotePropertyName active -NotePropertyValue $before.activity
  Save-C2Text $activityPath ($account | ConvertTo-Json -Depth 8 -Compress)
  $active = @($before.activity | Where-Object userId -CEQ $account.owner)
  if ($active.Count -ne 1 -or $active[0].partyId -cne $account.classic -or
      $account.games.Count -ne 1 -or $account.games[0].edition -cne '1.0.0' -or
      $account.games[0].id -cne $before.campaigns[0].id -or $account.games[0].version -ne 0 -or
      $account.games[0].status -cne 'ACTIVE' -or $active[0].adventureId -cne 'training-ground' -or
      $active[0].runStatus -cne 'ACTIVE' -or $active[0].combatStatus -cne 'ACTIVE' -or
      $active[0].version -ne 0 -or $active[0].phase -cne 'AWAITING_ACTION') {
    throw 'La actividad no corresponde a la referencia autorizada.'
  }
  $preHash = Get-C2Digest $reference
  $activityHash = Get-C2Digest $activityPath
  Assert-C2Target $sourceName
  if (Test-Path -LiteralPath $dump) { throw 'Respaldo preexistente.' }
  Invoke-C2Pg 'pg_dump.exe' ($pg + @('-Fc','-d',$sourceName,'-f',$dump))
  $size = (Get-Item -LiteralPath $dump).Length
  if (!$size) { throw 'Respaldo vacío.' }
  $digest = Get-C2Digest $dump
  Assert-C2Inventory $dump $toc
  $tocHash = Get-C2Digest $toc
  Save-C2Text (Join-Path $vault 'backup.txt') "$reviewed $size $digest $tocHash $preHash $activityHash"
  Write-Host "Respaldo de $size bytes con SHA-256 $digest"
}
```

Revisa `inventory.txt` y conserva el directorio privado. El archivo comprimido personalizado contiene datos confidenciales. El respaldo previo de C2.2 sirve como antecedente. Cada despliegue necesita su propio respaldo nuevo. La huella `$expected2` se obtuvo sobre una **copia migrada de esas mismas 32 filas**. Todavía no identifica el esquema de la base habitual.

## 4. Terminal 1 · Restauración identificada

Usa solo una copia nueva. Verifica cada referencia antes de restaurar y antes de desplegar.

```powershell
. {
  function Assert-C2Backup {
    if ((Get-C2Digest $dump) -cne $digest -or (Get-C2Digest $toc) -cne $tocHash -or
        (Get-C2Digest $reference) -cne $preHash -or (Get-C2Digest $activityPath) -cne $activityHash) {
      throw 'Ha cambiado el respaldo o su referencia.'
    }
  }
  function Assert-C2Empty {
    $empty = Read-C2Sql @'
SELECT NOT EXISTS (SELECT FROM pg_class WHERE relnamespace='public'::regnamespace)
   AND NOT EXISTS (SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace)
   AND NOT EXISTS (SELECT FROM pg_type WHERE typnamespace='public'::regnamespace)
'@
    if ($empty -cne 't') { throw 'El esquema de la nueva base contiene objetos.' }
  }
  Assert-C2Backup
  Assert-C2Target 'postgres'
  if ($trial -cnotmatch '^rpg_c2_verify_[0-9a-f]{32}$' -or $trial -cne "rpg_c2_verify_$tag" -or $trialOid -or
      (Read-C2Sql "SELECT count(*) FROM pg_database WHERE datname='$trial'") -cne '0') {
    throw 'Nombre ocupado o no reservado.'
  }
  Invoke-C2Pg 'createdb.exe' ($pg + @('--maintenance-db=postgres','--template=template0','--owner=rpg_local',$trial))
  $trialOid = Read-C2Sql "SELECT oid FROM pg_database WHERE datname='$trial' AND datdba=current_user::regrole"
  if ($trialOid -notmatch '^[1-9][0-9]*$' -or $trialOid -eq "$sourceOid") { throw 'OID incorrecto.' }
  $trialFile = Join-Path $vault 'trial.txt'
  Save-C2Text $trialFile "$trial $trialOid rpg_local $(Get-Date -Format o)"
  $trialHash = Get-C2Digest $trialFile
  Assert-C2Target $trial
  Assert-C2Empty
  Assert-C2Backup
  Invoke-C2Pg 'pg_restore.exe' ($pg + @('--exit-on-error','--single-transaction','--no-owner','--no-acl','-d',$trial,$dump))
  Assert-C2History $trial 4
  $restored = Save-C2Manifest $trial pre 'restored.json' $reference
  if ((Read-C2Activity) -cne $activity) { throw 'La copia tiene otra actividad.' }
  Assert-C2Backup
}
```

El segundo `pre` compara la copia con el original, incluidas todas las PK, columnas de C1, huellas por fila y actividad. Verifica los vínculos de cada campaña con su dueño, grupo y personajes. La identidad y el instante de captura pueden diferir. Si la restauración falla, conserva la copia y el error.

## 5. Terminal 1 · Ensayo sobre la copia

`db:migrate:deploy` aplica las migraciones pendientes del repositorio. Antes de llamarlo debe haber cinco locales y exactamente las cuatro primeras aplicadas. Se comprueba de nuevo `pre` en cada destino. El `post` de la copia usa su propio `pre`, ya contrastado con el original. La lectura `full` verifica independientemente las ocho tablas.

```powershell
. {
  function Save-C2Ddl([string]$Label) {
    $ddl = Read-C2Sql @'
SELECT jsonb_build_object(
 'columns',(SELECT jsonb_object_agg(attname,format_type(atttypid,atttypmod))
   FROM pg_attribute WHERE attrelid='public.campaign_runs'::regclass
   AND attname IN ('current_node_id','narrative_state') AND NOT attnotnull AND NOT atthasdef),
 'checks',(SELECT jsonb_object_agg(conname,pg_get_constraintdef(oid))
   FROM pg_constraint WHERE contype='c' AND convalidated AND (
     conrelid='public.campaign_decisions'::regclass OR
     (conrelid='public.campaign_runs'::regclass AND conname='campaign_runs_narrative_pair_check'))),
 'fk',(SELECT pg_get_constraintdef(oid) FROM pg_constraint
   WHERE conrelid='public.campaign_decisions'::regclass AND confrelid='public.campaign_runs'::regclass
     AND conname='campaign_decisions_campaign_run_id_user_id_fkey'
     AND contype='f' AND convalidated AND confmatchtype='s' AND confupdtype='r' AND confdeltype='r'),
 'indexes',(SELECT jsonb_object_agg(c.relname,pg_get_indexdef(c.oid))
   FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
   WHERE i.indisvalid AND i.indimmediate AND i.indisunique AND i.indpred IS NULL
   AND (i.indrelid='public.campaign_decisions'::regclass OR
     (i.indrelid='public.campaign_runs'::regclass AND c.relname='campaign_runs_id_user_id_key'))),
 'trigger',(SELECT pg_get_triggerdef(oid) FROM pg_trigger WHERE tgrelid='public.campaign_decisions'::regclass
   AND tgname='campaign_decisions_append_only' AND tgenabled='O' AND tgtype=27
   AND tgfoid='public.reject_campaign_decisions_mutation()'::regprocedure),
 'routine',pg_get_functiondef('public.reject_campaign_decisions_mutation()'::regprocedure),
 'populated', (SELECT count(*) FROM public.campaign_runs
   WHERE current_node_id IS NOT NULL OR narrative_state IS NOT NULL),
 'receipts',(SELECT count(*) FROM public.campaign_decisions))
'@
    $file = Join-Path $vault "$Label-ddl.json"
    Save-C2Text $file $ddl
    $d = $ddl | ConvertFrom-Json
    $c = $d.checks
    if ($d.columns.current_node_id -cne 'text' -or $d.columns.narrative_state -cne 'jsonb' -or
        @($c.PSObject.Properties).Count -ne 10 -or
        $c.campaign_runs_narrative_pair_check -cnotmatch 'IS TRUE.*schemaVersion.*variables.*IS TRUE' -or
        $c.campaign_decisions_version_step_check -cnotmatch 'bigint.*version_before\)::bigint \+ 1' -or
        $d.fk -cne 'FOREIGN KEY (campaign_run_id, user_id) REFERENCES campaign_runs(id, user_id) ON UPDATE RESTRICT ON DELETE RESTRICT' -or
        $d.indexes.campaign_runs_id_user_id_key -cnotlike '* (id, user_id)' -or
        $d.indexes.campaign_decisions_pkey -cnotlike '* (id)' -or
        $d.indexes.campaign_decisions_user_request_key_key -cnotlike '* (user_id, request_key)' -or
        $d.indexes.campaign_decisions_run_version_after_key -cnotlike '* (campaign_run_id, version_after)' -or
        !$d.trigger -or $d.routine -cnotmatch '23514' -or $d.populated -ne 0 -or $d.receipts -ne 0) {
      throw 'Revisa las definiciones físicas y los nulos SQL.'
    }
    $d | ConvertTo-Json -Depth 6 | Out-Host
    return Get-C2Digest $file
  }
  function Invoke-C2Migration([string]$Database, [string]$Label, [string]$Previous) {
    Assert-C2Sources
    Assert-C2Backup
    $live = @(Get-ChildItem -LiteralPath 'apps/api/prisma/migrations' -Directory | Sort-Object Name)
    if ($live.Count -ne 5 -or ($live.Name -join ',') -cne ($folders.Name -join ',')) {
      throw 'Ha cambiado la lista de migraciones.'
    }
    Assert-C2History $Database 4
    $null = Save-C2Manifest $Database pre "$Label-last-pre.json" $Previous
    if ((Read-C2Activity) -cne $activity) { throw 'Actividad distinta.' }
    Assert-C2Target $Database
    npm.cmd run db:migrate:deploy | Out-Host
    Assert-C2Exit
    Assert-C2History $Database 5
    $post = Save-C2Manifest $Database post "$Label-post.json" $Previous
    Assert-C2Target $Database
    npm.cmd run db:migrate:status | Out-Host
    Assert-C2Exit
    Assert-C2Target $Database
    npm.cmd run db:migrate:diff | Out-Host
    Assert-C2Exit
    Assert-C2Target $Database
    $definition = Save-C2Ddl $Label
    $full = Save-C2Manifest $Database full "$Label-full.json"
    if ($post.complete.sha256 -cne $full.complete.sha256 -or (Read-C2Activity) -cne $activity) {
      throw 'No coinciden los manifiestos o la actividad.'
    }
    return @{ complete = $full.complete.sha256; ddl = $definition }
  }
  $trialReference = Join-Path $vault 'restored.json'
  $trialPreHash = Get-C2Digest $trialReference
  $proof = Invoke-C2Migration $trial 'trial' $trialReference
  Assert-C2Target $trial
  npm.cmd run build:api
  Assert-C2Exit
  Assert-C2Sources
}
```

Comprueba en la salida la aplicación exclusiva de `20261230150000_add_narrative_graph`, cinco filas terminadas, estado al día y `No difference detected`. El script de diff usa `--from-config-datasource --to-schema prisma/schema.prisma --exit-code`. Solo 0 permite seguir. 1 indica error y 2 deriva. La compilación genera Prisma y construye el motor antes de NestJS.

En `trial-ddl.json` contrasta con el SQL los diez CHECK validados, incluidos ambos `IS TRUE`, tipos de JSONB, claves, triple verificación de `schemaVersion`, longitudes, identificadores reservados, 64 hexadecimales, límites INT4 y paso con BIGINT. Comprueba FK compuesta SIMPLE y RESTRICT, índices únicos inmediatos, trigger de fila anterior a UPDATE o DELETE y función de rechazo incondicional. Deben quedar cero pares poblados y cero recibos. La copia se conserva sin escrituras de juego.

## 6. Terminal 1 · Autorización futura y migración de la base habitual

**Solo después de la fusión, de la revisión del ensayo y de una decisión explícita de Darío.** Este paso es la única escritura prevista en la base habitual. Si faltan el resultado del ensayo, la revisión de las definiciones o la confirmación humana, detente aquí. El paso vuelve a comprobar `pre` después de la confirmación para detectar cambios durante la espera.

```powershell
. {
  Assert-C2Sources
  Assert-C2Backup
  if ((Get-C2Digest $trialFile) -cne $trialHash -or (Get-C2Digest $trialReference) -cne $trialPreHash) {
    throw 'La identidad o la referencia de la copia cambió.'
  }
  Assert-C2History $trial 5
  $again = Save-C2Manifest $trial post 'trial-again.json' $trialReference
  if ($proof.complete -cne $again.complete.sha256 -or $proof.ddl -cne (Save-C2Ddl 'trial-again')) {
    throw 'El ensayo ha cambiado.'
  }
  Assert-C2History $sourceName 4
  $null = Save-C2Manifest $sourceName pre 'before-approval.json' $reference
  if ((Read-C2Activity) -cne $activity) { throw 'Concilia la actividad.' }
  Write-Host "Destino $sourceName OID $sourceOid, 127.0.0.1:5432, revisión $reviewed"
  Write-Host "Migración $fifth, respaldo SHA-256 $digest"
  $required = "MIGRAR $sourceName OID $sourceOid $fifth"
  if ((Read-Host "Escribe exactamente $required") -cne $required) { throw 'Cancelado.' }
  $deployed = Invoke-C2Migration $sourceName 'destination' $reference
  if ($deployed.complete -cne $proof.complete -or $deployed.ddl -cne $proof.ddl) {
    throw 'El resultado de destino difiere de la copia. Mantén detenida la API.'
  }
}
```

Repite la revisión del bloque 5 sobre `destination-ddl.json`. Las huellas 7C y C1 deben permanecer intactas. La huella C2 y las definiciones físicas deben coincidir con las del ensayo del mismo respaldo.

## 7. Terminal 1 · API compilada

Usa un puerto local libre. Si el 3000 está ocupado, cambia `$env:API_PORT` por otro puerto libre de la sesión. Evita cualquier cliente distinto del verificador. NestJS quedará escuchando en primer plano y **no devolverá el prompt** mientras siga activo. Copia el identificador de verificación y mantén abierta la terminal.

```powershell
. {
  Assert-C2Sources
  Assert-C2Backup
  Assert-C2History $sourceName 5
  $ready = Save-C2Manifest $sourceName full 'before-http.json'
  if ($ready.complete.sha256 -cne $deployed.complete -or $deployed.complete -cne $proof.complete -or
      $deployed.ddl -cne $proof.ddl) { throw 'Falta la igualdad previa al arranque.' }
  if ($env:API_PORT -notmatch '^[1-9][0-9]{3,4}$' -or [int]$env:API_PORT -gt 65535 -or
      ([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port -contains [int]$env:API_PORT)) {
    throw 'Puerto inválido u ocupado.'
  }
  Assert-C2Target $sourceName
  Write-Host "Identificador para la terminal 2 = $tag"
  @'
import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
const [vault, tag, pre, activity] = process.argv.slice(2);
const port = Number(process.env.API_PORT);
const deadline = setTimeout(() => {
  console.error('NestJS no completó el arranque en 30 s.');
  process.exit(1);
}, 30000);
await import('./apps/api/dist/main.js');
clearTimeout(deadline);
const {SystemRoot, ProgramFiles, USERPROFILE, LOCALAPPDATA, TEMP, PSModulePath} = process.env;
const shell = join(SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
const query = `(Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort ${port} -State Listen -ErrorAction Stop).OwningProcess`;
const owner = execFileSync(shell,['-NoProfile','-NonInteractive','-Command',query],{
  env:{SystemRoot, ProgramFiles, USERPROFILE, LOCALAPPDATA, TEMP, PSModulePath},
  timeout:10000, windowsHide:true, encoding:'utf8'
});
if (owner.trim() !== String(process.pid)) throw new Error('El propietario del puerto no es esta API.');
writeFileSync(join(vault,'server.json'), JSON.stringify({
  tag, pre, activity, pid:process.pid, port
}), {flag:'wx'});
console.log('Preparada para la terminal 2');
'@ | node.exe --input-type=module - $vault $tag $preHash $activityHash
  Assert-C2Exit
  if (!(Test-Path -LiteralPath (Join-Path $vault 'http-ok.txt'))) { throw 'La API terminó antes de completar la verificación HTTP.' }
}
```

Espera el mensaje «Preparada para la terminal 2». El módulo compilado espera a que termine `app.listen`. El bloque limita la espera del arranque a 30 s y concede hasta 10 s a Windows PowerShell para comprobar que el único listener en `127.0.0.1` y el puerto elegido pertenece a este PID. Solo entonces registra `server.json` y emite el aviso. La terminal 2 vuelve a comprobar la identidad antes de los GET. Si el arranque falla, vence un plazo o el proceso termina antes de completar la verificación, conserva la copia y consulta [Diagnóstico](#diagnóstico).

## 8. Terminal 2 · Contraste HTTP de solo lectura

Con la misma cuenta Windows, abre una terminal nueva. Este bloque lee el PID, el puerto y las referencias privadas del identificador introducido. Solo hace GET directos a la API compilada. Se comparan los IDs localmente sin imprimirlos.

```powershell
. {
  $ErrorActionPreference = 'Stop'
  $OutputEncoding = [Text.UTF8Encoding]::new($false)
  $tag = Read-Host 'Identificador de la terminal 1'
  if ($tag -cnotmatch '^[0-9a-f]{32}$') { throw 'Identificador inválido.' }
  $vault = Join-Path $env:LOCALAPPDATA "RPG-C2-$tag"
  $node = Join-Path $env:APPDATA 'fnm\node-versions\v24.24.0\installation\node.exe'
  $info = Get-Content -Raw -Encoding utf8 -LiteralPath (Join-Path $vault 'server.json') | ConvertFrom-Json
  $listener = @(Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort $info.port -State Listen)
  if ($info.tag -cne $tag -or $listener.Count -ne 1 -or $listener[0].OwningProcess -ne $info.pid) {
    throw 'API distinta de la iniciada en la terminal 1.'
  }
  @'
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
const [vault, tag] = process.argv.slice(2);
const bytes = name => readFileSync(join(vault,name));
const sha = name => createHash('sha256').update(bytes(name)).digest('hex');
const read = name => JSON.parse(bytes(name).toString('utf8').replace(/^\uFEFF/,''));
const results = [];
let step = 'reference';
try {
  assert.equal(process.version,'v24.24.0');
  const server = read('server.json');
  assert.equal(server.tag,tag);
  assert.equal(sha('activity.json'),server.activity);
  assert.equal(sha('pre.json'),server.pre);
  const pre = read('pre.json'), account = read('activity.json');
  assert.deepEqual(account.active,pre.activity);
  const own = pre.activity.filter(a => a.userId === account.owner);
  assert.equal(own.length,1);
  const [a] = own;
  assert.equal(a.partyId,account.classic);
  const get = async (path, status=200, privateData=false) => {
    step = path.replace(/campaign-runs\/.*/, 'campaign-runs/detail');
    const res = await fetch('http://127.0.0.1:' + server.port + '/api/' + path,
      {method:'GET',redirect:'error',signal:AbortSignal.timeout(10000)});
    assert.equal(res.status,status);
    const cache = res.headers.get('cache-control');
    if (privateData) assert.equal(cache,'no-store');
    results.push({step,status,cache});
    console.log(step,status,cache ?? '');
    if (status === 204) { assert.equal(await res.text(),''); return null; }
    return res.json();
  };
  const health = await get('health');
  assert.equal(health.status,'ok');
  assert.equal(health.engine.name,'@rpg/engine');
  const party = await get('party',200,true);
  assert.equal(party.id,a.partyId);
  assert.equal(party.characters.length,3);
  const adventures = await get('adventures');
  assert(Array.isArray(adventures));
  assert(adventures.some(x => x.adventureId === 'training-ground'));
  assert(adventures.some(x => x.adventureId === 'goblin-hideout'));
  const catalog = await get('campaigns',200,true);
  assert(Array.isArray(catalog));
  assert.deepEqual(catalog.map(x => [x.campaignId,x.contentVersion]),[['last-bell','1.1.0']]);
  assert.equal(catalog[0].classes.length,3);
  const games = await get('campaign-runs',200,true);
  assert(Array.isArray(games));
  assert.deepEqual(games.map(g => g.campaignRunId),account.games.map(g => g.id));
  const owned = pre.campaigns.filter(g => g.userId === account.owner);
  assert.equal(owned.length,games.length);
  for (const [i,g] of account.games.entries()) {
    const saved = owned.find(x => x.id === g.id);
    assert(saved && saved.contentVersion === '1.0.0' && saved.partyId === g.group);
    const detail = await get('campaign-runs/' + saved.id,200,true);
    for (const view of [games[i],detail]) {
      assert.equal(view.campaignRunId,saved.id);
      assert.equal(view.campaignId,saved.campaignId);
      assert.equal(view.contentVersion,saved.contentVersion);
      assert.equal(view.status,g.status);
      assert.equal(view.version,g.version);
    }
    assert.equal(detail.narrative,null);
    assert.equal(detail.party.id,saved.partyId);
    assert.equal(detail.currentProtagonistId,g.hero);
    assert.equal(games[i].protagonist?.id ?? null,g.hero);
    assert.deepEqual(detail.party.characters.map(x => x.id).sort(),saved.characterIds.slice().sort());
  }
  const inCombat = a.combatStatus === 'ACTIVE';
  const run = await get('adventure-runs/active',a.adventureRunId ? 200 : 204);
  const combat = await get('combats/active',inCombat ? 200 : 204);
  if (run) {
    const phase = inCombat ? 'IN_COMBAT' : 'BETWEEN_ENCOUNTERS';
    assert.equal(run.id,a.adventureRunId);
    assert.equal(run.adventureId,a.adventureId);
    assert.equal(run.contentVersion,a.contentVersion);
    assert.equal(run.status,a.runStatus);
    assert.equal(run.runPhase,phase);
    assert.equal(run.finishedAt,null);
    assert.equal(run.grantedRewards,null);
    assert.equal(run.activeCombatId,inCombat ? a.lastCombatId : null);
    assert.equal(run.lastCombat.id,a.lastCombatId);
    assert.equal(run.lastCombat.status,a.combatStatus);
    assert.equal(run.lastCombat.version,a.version);
    assert.equal(run.lastCombat.encounterId,a.encounterId);
    assert.equal(run.lastCombat.encounterIndex,a.encounterIndex);
    if (combat) {
      assert.equal(run.nextEncounter,null);
      assert.equal(combat.combatId,a.lastCombatId);
      assert.equal(combat.adventureRunId,run.id);
      assert.equal(combat.adventureId,a.adventureId);
      assert.equal(combat.status,a.combatStatus);
      assert.equal(combat.version,a.version);
      assert.equal(combat.runPhase,phase);
      assert.equal(combat.isLastCombat,true);
      assert.equal(combat.encounter.id,a.encounterId);
      assert.equal(combat.encounterIndex,a.encounterIndex);
      assert.equal(combat.state.phase,a.phase);
      assert.equal(combat.state.outcome,null);
    }
  } else assert.equal(combat,null);
  writeFileSync(join(vault,'http.json'),JSON.stringify(results),{flag:'wx'});
  writeFileSync(join(vault,'http-ok.txt'),[tag,server.pre,server.activity,sha('http.json')].join(' '),{flag:'wx'});
} catch {
  console.error('Verificación HTTP incompleta en ' + step);
  process.exitCode = 1;
}
'@ | & $node --input-type=module - $vault $tag
  if ($LASTEXITCODE -ne 0) { throw 'No certifiques el despliegue. Conserva la copia.' }
  Write-Host 'GET verificados. Vuelve a la terminal 1.'
}
```

Con las 32 filas actuales se esperan ocho respuestas 200. Las de grupo y campañas deben incluir `Cache-Control: no-store`. El catálogo ofrece `last-bell@1.1.0`. El listado raíz contiene una partida `1.0.0` con `narrative: null` en el detalle. Ambas rutas activas deben devolver el entrenamiento y el combate que figuran en `pre`. Un 204 indicaría una discrepancia. El código obtiene esas expectativas del manifiesto conciliado y contempla la falta de actividad si en el futuro se aprueba otra referencia.

## 9. Terminal 1 · Certificación y retirada de la copia

Solo tras «GET verificados», vuelve a la terminal 1, pulsa Ctrl+C una vez y espera a recuperar el prompt. La interrupción voluntaria de Node puede dar un código de salida distinto de cero. Cualquier otro fallo del bloque 7 o una salida antes de terminar el 8 requiere diagnóstico. El siguiente bloque comprueba PID, puerto y sesiones antes de certificar.

```powershell
. {
  $server = Get-Content -Raw -Encoding utf8 -LiteralPath (Join-Path $vault 'server.json') | ConvertFrom-Json
  if ($server.tag -cne $tag -or $server.pre -cne $preHash -or $server.activity -cne $activityHash -or
      (Get-Process -Id $server.pid -ErrorAction SilentlyContinue) -or
      ([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port -contains $server.port)) {
    throw 'Comprueba la detención y la identidad de la API.'
  }
  $ok = [IO.File]::ReadAllText((Join-Path $vault 'http-ok.txt'),$utf8)
  $httpHash = Get-C2Digest (Join-Path $vault 'http.json')
  if ($ok -cne "$tag $preHash $activityHash $httpHash") { throw 'Falta la confirmación HTTP correcta.' }
  Assert-C2Sources
  Assert-C2Backup
  Assert-C2History $sourceName 5
  $final = Save-C2Manifest $sourceName full 'after-http.json'
  if ((Read-C2Activity) -cne $activity -or $final.complete.sha256 -cne $ready.complete.sha256 -or
      $final.complete.sha256 -cne $proof.complete -or $deployed.ddl -cne (Save-C2Ddl 'after-http')) {
    throw 'Diferencias tras los GET. Conserva la copia.'
  }
  if ($trial -cnotmatch '^rpg_c2_verify_[0-9a-f]{32}$' -or $trial -cne "rpg_c2_verify_$tag" -or
      $trialOid -notmatch '^[1-9][0-9]*$' -or $trialOid -eq "$sourceOid" -or $trial -ceq $sourceName -or
      (Get-C2Digest $trialFile) -cne $trialHash -or
      ![IO.File]::ReadAllText($trialFile,$utf8).StartsWith("$trial $trialOid rpg_local ")) {
    throw 'La copia no coincide con la reserva.'
  }
  Assert-C2History $trial 5
  $lastTrial = Save-C2Manifest $trial full 'trial-final.json'
  if ($lastTrial.complete.sha256 -cne $final.complete.sha256) { throw 'La copia ha cambiado.' }
  Assert-C2Target 'postgres'
  $where = "datname='$trial' OR oid=$trialOid"
  $check = @(Read-C2Sql "SELECT datname,oid,pg_get_userbyid(datdba),(SELECT count(*) FROM pg_stat_activity WHERE datid=d.oid) FROM pg_database d WHERE $where")
  if ($check.Count -ne 1 -or $check[0] -cne "$trial|$trialOid|rpg_local|0") { throw 'Retirada bloqueada.' }
  Invoke-C2Pg 'dropdb.exe' ($pg + @('--maintenance-db=postgres',$trial))
  if ((Read-C2Sql "SELECT count(*) FROM pg_database WHERE $where") -cne '0') { throw 'Comprueba la retirada.' }
  $certificate = [ordered]@{
    capturedAt = Get-Date -Format o
    tag = $tag
    revision = $reviewed
    sources = $sourceHash
    database = $sourceName
    oid = $sourceOid
    backup = $digest
    pre = $preHash
    activity = $activityHash
    historical = $before.historical.sha256
    c1 = $before.c1.sha256
    complete = $final.complete.sha256
    ddl = $deployed.ddl
    http = $httpHash
    retired = $check[0]
    absentByNameAndOid = $true
  }
  Save-C2Text (Join-Path $vault 'certificate.json') ($certificate | ConvertTo-Json)
  $certificate
  Set-Location -LiteralPath $repo
  foreach ($name in 'POSTGRES_HOST','POSTGRES_PORT','POSTGRES_DB','POSTGRES_USER','POSTGRES_PASSWORD','DEV_USERNAME','NODE_ENV','API_PORT') {
    Remove-Item -LiteralPath "Env:$name"
  }
  Write-Host "Conserva $vault. Instalación auxiliar de esta sesión en $work"
}
```

Guarda el directorio privado completo, incluido `certificate.json`. Verifica la retirada por nombre y OID y la igualdad de las tres huellas autorizadas. Cierra ambas terminales para descartar el PATH y las variables locales. Retira manualmente solo la instalación auxiliar `RPG-C2-stage-…` que coincida con el identificador de esta sesión. El respaldo debe quedar fuera de esa carpeta. Antes de reanudar el desarrollo comprueba que la instalación habitual y su cliente generado corresponden a la revisión certificada. Mantén `npm ci` fuera de OneDrive.

## Diagnóstico

- **Antes de migrar**. Una discrepancia de SHA, esquema, OID, historial, actividad, DDL, recuentos, respaldo o referencias exige detenerse. Conserva cada evidencia, identifica el origen de la diferencia y pide conciliación. Si se autoriza otra referencia, revisa todas las expectativas afectadas y comienza una sesión nueva con respaldo nuevo.
- **Fallo de despliegue o pérdida de conexión**. Mantén detenidos los clientes. Comprueba en solo lectura la identidad y el historial mediante `Assert-C2Target` y `Read-C2Sql`. Examina `finished_at`, `rolled_back_at`, el registro de Prisma y la presencia de los objetos de C2. El SQL emplea una transacción, pero un fallo del cliente no determina si se confirmó. Guarda el error y evita repetir el despliegue.
- **Tras el commit**. Ante deriva, error de arranque, fallo HTTP o diferencia de datos, detén solo la API propia. Conserva ambos destinos y el respaldo. Contrasta los manifiestos con el ensayo, investiga la causa y acuerda por separado cualquier reparación o recuperación en otra base. No modifiques checksums, fuerces el historial ni restaures sobre la base habitual.
- **Retirada bloqueada**. Conserva el nombre y OID anotados. Identifica sesiones adicionales sin cerrarlas por la fuerza. Contrasta el registro en mantenimiento por nombre y OID antes de autorizar una retirada posterior. Si la copia ya desapareció, investiga el último resultado antes de darla por retirada.

## Ensayo en la rama

El ensayo de C2.3 usa dos bases nuevas. La primera reproduce C1 desde el respaldo de C2.2 contrastado con su índice, manifiesto e inventario. La segunda recibe el respaldo nuevo de la primera. Sustituye el destino habitual **antes de ejecutar cualquier bloque** por ese origen temporal y su OID reservado. Verifica ambas identidades antes de cada lote. El ensayo adapta la revisión a la rama y a sus fuentes aún sin commit, usa una carpeta privada de evidencias, un puerto libre y una confirmación simulada exclusiva del origen temporal. Tras las lecturas verifica y retira también el origen por identidad. Las comprobaciones de juego y las pruebas de integración requieren otros destinos independientes.

Para distinguir el diagnóstico clásico de la preservación, `db:check` comprueba el seed y muestra siete recuentos. `campaign-integrity.ts full` registra las ocho tablas de dominio, incluidas las decisiones. La [guía de persistencia](narrative-persistence.md) describe sus modos. La fusión, el SHA de `main`, la conciliación de la base habitual, el respaldo nuevo del despliegue real y la autorización del bloque 6 quedan pendientes de Darío.
