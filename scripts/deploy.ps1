[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)] [string] $ProjectRef,
  [string] $SiteUrl = 'https://digistorify.com',
  [string] $Branch = 'main',
  [switch] $SkipGitHub,
  [switch] $SkipSecrets
)

$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

function Require-Command([string] $Command) {
  if (-not (Get-Command $Command -ErrorAction SilentlyContinue)) { throw "$Command is required but was not found in PATH." }
}
function Read-PlainSecret([string] $Name) {
  $secure = Read-Host -Prompt $Name -AsSecureString
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

# The Supabase CLI is a project devDependency (npm i): use it via npx when no global binary exists.
if (-not (Get-Command supabase -ErrorAction SilentlyContinue)) {
  Require-Command npx
  function supabase { npx --no-install supabase @args; if ($LASTEXITCODE) { throw "supabase $($args[0]) failed ($LASTEXITCODE)" } }
}
if (-not $SkipGitHub) { Require-Command git }

if (-not (Test-Path 'supabase/migrations')) { New-Item -ItemType Directory -Path 'supabase/migrations' | Out-Null }
$migration = 'supabase/migrations/20260822000000_digistore_schema.sql'
if (-not (Test-Path $migration)) {
  Copy-Item 'supabase/schema.sql' $migration
  Write-Host "Created initial migration: $migration" -ForegroundColor Yellow
}

Write-Host 'Signing in and linking Supabase…' -ForegroundColor Cyan
supabase login
supabase link --project-ref $ProjectRef

# Values in .env (gitignored) are used when present; anything missing is prompted for.
$dotenv = @{}
if (Test-Path '.env') {
  Get-Content '.env' | ForEach-Object {
    # KEY=value, ignoring a trailing "  # comment" (values never contain " #").
    if ($_ -match '^\s*([A-Z0-9_]+)\s*=\s*(.*?)(\s+#.*)?$') { $dotenv[$matches[1]] = $matches[2].Trim().Trim('"') }
  }
}
function Secret([string] $Name, [switch] $Optional) {
  if ($dotenv.ContainsKey($Name) -and $dotenv[$Name]) { return $dotenv[$Name] }
  if ($Optional) { return $null }
  return (Read-PlainSecret $Name)
}

if (-not $SkipSecrets) {
  $secrets = [ordered]@{
    SUPABASE_URL = "https://$ProjectRef.supabase.co"
    SUPABASE_ANON_KEY = (Secret 'SUPABASE_ANON_KEY')
    SUPABASE_SERVICE_ROLE_KEY = (Secret 'SUPABASE_SERVICE_ROLE_KEY')
    PUBLIC_SITE_URL = $SiteUrl
    ALLOWED_ORIGINS = (Secret 'ALLOWED_ORIGINS' -Optional)
    SUPABASE_FUNCTIONS_URL = "https://$ProjectRef.supabase.co/functions/v1"
    STORE_NAME = 'Digistorify'
    CRON_SECRET = (Secret 'CRON_SECRET')
    # In-app payments — Flutterwave V4 (card / mobile money / bank transfer)
    FLUTTERWAVE_ENV = (Secret 'FLUTTERWAVE_ENV' -Optional)
    FLUTTERWAVE_V4_CLIENT_ID = (Secret 'FLUTTERWAVE_V4_CLIENT_ID')
    FLUTTERWAVE_V4_CLIENT_SECRET = (Secret 'FLUTTERWAVE_V4_CLIENT_SECRET')
    FLUTTERWAVE_V4_ENC_KEY = (Secret 'FLUTTERWAVE_V4_ENC_KEY')
    FLUTTERWAVE_V4_WEBHOOK_HASH = (Secret 'FLUTTERWAVE_V4_WEBHOOK_HASH')
    # Sandbox credentials, used only while FLUTTERWAVE_ENV=sandbox
    FLUTTERWAVE_V4_TEST_CLIENT_ID = (Secret 'FLUTTERWAVE_V4_TEST_CLIENT_ID' -Optional)
    FLUTTERWAVE_V4_TEST_CLIENT_SECRET = (Secret 'FLUTTERWAVE_V4_TEST_CLIENT_SECRET' -Optional)
    FLUTTERWAVE_V4_TEST_ENC_KEY = (Secret 'FLUTTERWAVE_V4_TEST_ENC_KEY' -Optional)
    FLUTTERWAVE_V4_TEST_WEBHOOK_HASH = (Secret 'FLUTTERWAVE_V4_TEST_WEBHOOK_HASH' -Optional)
    # Crypto — NOWPayments
    NOWPAYMENTS_API_KEY = (Secret 'NOWPAYMENTS_API_KEY')
    NOWPAYMENTS_IPN_SECRET = (Secret 'NOWPAYMENTS_IPN_SECRET')
    # AI journal drafts — OpenRouter
    OPENROUTER_API_KEY = (Secret 'OPENROUTER_API_KEY')
    OPENROUTER_MODEL = (Secret 'OPENROUTER_MODEL' -Optional)
    NEWS_API_KEY = (Secret 'NEWS_API_KEY' -Optional)
    UNSPLASH_ACCESS_KEY = (Secret 'UNSPLASH_ACCESS_KEY' -Optional)
    # Email — abandoned-cart reminders (Resend)
    RESEND_API_KEY = (Secret 'RESEND_API_KEY' -Optional)
    EMAIL_FROM = (Secret 'EMAIL_FROM' -Optional)
    EMAIL_REPLY_TO = (Secret 'EMAIL_REPLY_TO' -Optional)
    EMAIL_LINK_SECRET = (Secret 'EMAIL_LINK_SECRET' -Optional)
  }
  foreach ($entry in $secrets.GetEnumerator()) {
    if ($null -ne $entry.Value -and $entry.Value -ne '') { supabase secrets set "$($entry.Key)=$($entry.Value)" --project-ref $ProjectRef }
  }
  # Flutterwave V3 is gone: remove any legacy V3 key or hash still stored.
  try { supabase secrets unset FLW_SECRET_KEY FLW_SECRET_HASH --project-ref $ProjectRef 2>$null } catch { Write-Host 'No legacy V3 secrets to remove.' }
}

Write-Host 'Previewing database migration…' -ForegroundColor Cyan
supabase db push --dry-run --remote
$answer = Read-Host 'Apply the migration to the linked project? Type DEPLOY to continue'
if ($answer -ne 'DEPLOY') { throw 'Deployment cancelled before database changes.' }
supabase db push --remote

# Gateways and cron call these without a Supabase JWT; each verifies its own signature / secret.
$publicNoJwtFunctions = @('flutterwave-callback', 'ad-funding-callback', 'nowpayments-ipn', 'ad-funding-ipn', 'sitemap', 'search-index', 'daily-content', 'download-book', 'reconcile-settlements', 'run-payouts', 'flutterwave-transfer-webhook', 'cart-reminders', 'email-unsubscribe', 'product-update-emails')

@('pay','create-flutterwave-payment','create-nowpayments-payment','create-ad-funding-payment','flutterwave-callback','ad-funding-callback','nowpayments-ipn','ad-funding-ipn','download-book','sitemap','search-index','daily-content','admin-dashboard','inspect-product-archive','reconcile-settlements','run-payouts','flutterwave-transfer-webhook','cart-reminders','email-unsubscribe','product-update-emails') | ForEach-Object {
  Write-Host "Deploying Edge Function: $_" -ForegroundColor Cyan
  if ($publicNoJwtFunctions -contains $_) {
    supabase functions deploy $_ --no-verify-jwt --project-ref $ProjectRef
  } else {
    supabase functions deploy $_ --project-ref $ProjectRef
  }
}

if (-not $SkipGitHub) {
  $env:SUPABASE_URL = "https://$ProjectRef.supabase.co"
  $env:PUBLIC_SITE_URL = $SiteUrl

  Write-Host 'Pre-rendering blog/ and product/ pages from live data…' -ForegroundColor Cyan
  node tools/prerender.mjs
  node tools/harden-pages.mjs

  Write-Host 'Regenerating sitemap.xml from live data…' -ForegroundColor Cyan
  node tools/generate-sitemap.mjs

  git add --all
  $changes = git status --porcelain
  if ($changes) { git commit -m 'Deploy Digistorify' }
  git push origin $Branch
  Write-Host 'GitHub deployment pushed. Ensure GitHub Pages is configured to serve the repository root from this branch.' -ForegroundColor Green
}

Write-Host "Deployment complete. In Supabase Auth, set Site URL and auth.html redirect URL to $SiteUrl." -ForegroundColor Green
