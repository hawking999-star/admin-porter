param(
  [ValidateRange(1, 25)]
  [int]$BatchSize = 25,
  [ValidateRange(1, 3)]
  [int]$Workers = 3,
  [ValidateRange(0, 10000)]
  [int]$MaxBatches = 0,
  [string]$LogPath,
  [string]$StatePath
)

$ErrorActionPreference = 'Stop'
$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Split-Path -Parent $scriptRoot
$workerRoot = Join-Path $repoRoot 'railway-worker'
$python = Join-Path $repoRoot '.venv-worker\Scripts\python.exe'
$processor = Join-Path $scriptRoot 'process-audio-v2-queue.py'

if (-not $LogPath) {
  $LogPath = Join-Path $repoRoot 'output\audio-revision3-migration.log'
}
if (-not $StatePath) {
  $StatePath = Join-Path $repoRoot 'output\audio-revision3-migration-state.json'
}

New-Item -ItemType Directory -Path (Split-Path -Parent $LogPath) -Force | Out-Null
New-Item -ItemType Directory -Path (Split-Path -Parent $StatePath) -Force | Out-Null

function Write-MigrationLog([string]$Message) {
  $line = "[$([DateTimeOffset]::UtcNow.ToString('o'))] $Message"
  $line | Tee-Object -FilePath $LogPath -Append
}

function Write-MigrationState([string]$Status, [int]$Batch, [object]$Details) {
  [ordered]@{
    status = $Status
    batch = $Batch
    updated_at = [DateTimeOffset]::UtcNow.ToString('o')
    details = $Details
  } | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $StatePath -Encoding utf8
}

if (-not (Test-Path -LiteralPath $python)) {
  throw "Python environment not found: $python"
}

Push-Location $workerRoot
try {
  $variables = npx --yes '@railway/cli' variable list --service admin-porter --environment production --json |
    ConvertFrom-Json
  if (-not $variables.SUPABASE_SERVICE_ROLE_KEY -or -not $variables.SUPABASE_URL) {
    throw 'Required Railway variables are unavailable.'
  }

  $env:TASK_SUPABASE_KEY = $variables.SUPABASE_SERVICE_ROLE_KEY
  $env:SUPABASE_URL = $variables.SUPABASE_URL
  $rpcUri = "$($variables.SUPABASE_URL.TrimEnd('/'))/rest/v1/rpc/worker_enqueue_audio_revision3_batch"
  $headers = @{
    Authorization = "Bearer $($variables.SUPABASE_SERVICE_ROLE_KEY)"
    apikey = $variables.SUPABASE_SERVICE_ROLE_KEY
    'Content-Type' = 'application/json'
  }

  $batch = 0
  Write-MigrationState 'running' $batch @{ batch_size = $BatchSize; workers = $Workers }
  Write-MigrationLog "Migration started (batch_size=$BatchSize workers=$Workers)."

  while ($true) {
    if ($MaxBatches -gt 0 -and $batch -ge $MaxBatches) {
      Write-MigrationState 'paused' $batch @{ reason = 'max_batches_reached' }
      Write-MigrationLog "Migration paused after $batch batch(es)."
      exit 0
    }

    $enqueue = Invoke-RestMethod -Uri $rpcUri -Method Post -Headers $headers -Body (
      @{ p_limit = $BatchSize } | ConvertTo-Json -Compress
    ) -TimeoutSec 90
    $status = [string]$enqueue.status
    $queued = [int]($enqueue.queued ?? 0)

    if ($status -eq 'complete' -and $queued -eq 0) {
      Write-MigrationState 'complete' $batch $enqueue
      Write-MigrationLog "Migration completed after $batch batch(es)."
      exit 0
    }
    if ($status -eq 'blocked_failed') {
      Write-MigrationState 'blocked' $batch $enqueue
      Write-MigrationLog "Migration stopped because failed remediation rows require review."
      exit 2
    }

    if ($status -eq 'queued') {
      $batch++
      Write-MigrationState 'running' $batch $enqueue
      Write-MigrationLog "Batch $batch queued ($queued track(s), remaining including batch=$($enqueue.remaining_including_batch))."
      $limit = $queued
    } elseif ($status -eq 'waiting_batch') {
      Write-MigrationLog "Resuming $($enqueue.active_remediations) active remediation(s)."
      $limit = [Math]::Min([int]$enqueue.active_remediations, $BatchSize)
    } elseif ($status -eq 'waiting_cleanup') {
      Write-MigrationLog "Draining $($enqueue.pending_deletions) pending deletion(s)."
      $limit = 0
    } else {
      throw "Unexpected enqueue status: $status"
    }

    & $python $processor --limit $limit --workers $Workers 2>&1 |
      Tee-Object -FilePath $LogPath -Append
    if ($LASTEXITCODE -ne 0) {
      Write-MigrationState 'blocked' $batch @{ reason = 'processor_failed'; exit_code = $LASTEXITCODE }
      Write-MigrationLog "Migration stopped because the processor returned exit code $LASTEXITCODE."
      exit $LASTEXITCODE
    }
  }
} catch {
  $safeMessage = [string]$_.Exception.Message
  if ($env:TASK_SUPABASE_KEY) {
    $safeMessage = $safeMessage.Replace($env:TASK_SUPABASE_KEY, '[redacted]')
  }
  Write-MigrationState 'blocked' ($batch ?? 0) @{ reason = 'runner_exception'; message = $safeMessage }
  Write-MigrationLog "Migration stopped: $safeMessage"
  exit 3
} finally {
  Remove-Item Env:TASK_SUPABASE_KEY -ErrorAction SilentlyContinue
  Remove-Item Env:SUPABASE_URL -ErrorAction SilentlyContinue
  Pop-Location
}
