# Turns on the blog autopilot (8 AI posts/day, auto-published and auto-indexed).
#
# Prerequisites (one time):
#   - Supabase CLI installed and logged in:  supabase login
#   - Migrations applied, including 20261212000000_inapp_payments_and_cms_blog_bridge.sql
#     (CMS -> blog_posts mirror) and 20261212100000_blog_autopublish.sql:
#       supabase db push
#   - GitHub CLI logged in (gh auth status)
#
# What it does:
#   1. Copies the generator keys from .env into Supabase function secrets.
#   2. Deploys the daily-content Edge Function.
#   3. Sets the repo variable BLOG_AUTOPILOT=on, which un-gates the autopilot
#      step in .github/workflows/refresh-content.yml.
#
# Search-indexing secrets (Google service account, IndexNow, CRON_SECRET) live
# in GitHub Actions secrets, not Supabase; re-sync them with -SyncGitHubSecrets.
[CmdletBinding()]
param(
  [string] $ProjectRef = 'synnepvvxpluoydkmphb',
  [string] $Repo = 'PPHTutorial/digital-shop',
  [int] $PostsPerDay = 8,
  [switch] $SyncGitHubSecrets
)

$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

function Read-DotEnv([string] $Path) {
  $map = @{}
  foreach ($line in Get-Content $Path) {
    if ($line -match '^\s*([A-Z0-9_]+)\s*=\s*(.*)$') {
      $value = $Matches[2].Trim()
      if ($value.Length -ge 2 -and $value.StartsWith('"') -and $value.EndsWith('"')) { $value = $value.Substring(1, $value.Length - 2) }
      $map[$Matches[1]] = $value
    }
  }
  return $map
}

function Write-TempEnv([hashtable] $Env, [string[]] $Keys) {
  $file = New-TemporaryFile
  $lines = foreach ($k in $Keys) { if ($Env[$k]) { "$k=`"$($Env[$k])`"" } }
  Set-Content -Path $file -Value $lines -Encoding utf8NoBOM
  return $file
}

$envMap = Read-DotEnv '.env'

# 1. Supabase function secrets for the generator.
$supabaseKeys = 'OPENROUTER_API_KEY', 'OPENROUTER_MODEL', 'NEWS_API_KEY', 'UNSPLASH_ACCESS_KEY', 'CRON_SECRET', 'PUBLIC_SITE_URL', 'ALLOWED_ORIGINS'
$tmp = Write-TempEnv $envMap $supabaseKeys
try {
  Write-Host 'Setting Supabase function secrets…' -ForegroundColor Cyan
  supabase secrets set --env-file $tmp --project-ref $ProjectRef
} finally { Remove-Item $tmp -Force }

# 2. Deploy the generator (cron calls it with x-cron-secret, so no JWT check at the gateway).
Write-Host 'Deploying daily-content…' -ForegroundColor Cyan
supabase functions deploy daily-content --no-verify-jwt --project-ref $ProjectRef

# 3. GitHub side.
if ($SyncGitHubSecrets) {
  $ghKeys = 'GOOGLE_INDEXING_CLIENT_EMAIL', 'GOOGLE_INDEXING_PRIVATE_KEY', 'INDEXNOW_KEY', 'CRON_SECRET'
  $tmp = Write-TempEnv $envMap $ghKeys
  try { gh secret set --env-file $tmp --repo $Repo } finally { Remove-Item $tmp -Force }
}
gh variable set BLOG_POSTS_PER_DAY --body "$PostsPerDay" --repo $Repo
gh variable set BLOG_AUTOPILOT --body 'on' --repo $Repo

Write-Host "Blog autopilot on: $PostsPerDay posts/day. Kick off a run now with:" -ForegroundColor Green
Write-Host "  gh workflow run refresh-content.yml --repo $Repo"
Write-Host "Pause it any time:  gh variable set BLOG_AUTOPILOT --body off --repo $Repo"
