function Install-PortableNode {
    $dir = Join-Path $env:LOCALAPPDATA "VencordNode"
    if (Test-Path (Join-Path $dir "node.exe")) {
        return $dir
    }

    $arch = switch ($env:PROCESSOR_ARCHITECTURE) {
        "ARM64" { "arm64" }
        "x86" { "x86" }
        default { "x64" }
    }

    Write-Host "Node.js was not found. Downloading a portable copy (one time, no admin needed) ..."
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $previous = $ProgressPreference
    $ProgressPreference = "SilentlyContinue"
    $zip = $null
    $staging = $null
    try {
        $index = Invoke-RestMethod "https://nodejs.org/dist/index.json" -UseBasicParsing
        $release = @($index | Where-Object { $_.lts })[0]
        if ($release -eq $null) {
            throw "Could not find a Node.js LTS release."
        }
        $version = $release.version
        $name = "node-$version-win-$arch"
        $base = "https://nodejs.org/dist/$version"
        $zip = Join-Path ([IO.Path]::GetTempPath()) "$name.zip"
        $staging = Join-Path ([IO.Path]::GetTempPath()) "$name-extract"

        if (Test-Path $staging) {
            Remove-Item -LiteralPath $staging -Recurse -Force
        }

        Invoke-WebRequest "$base/$name.zip" -OutFile $zip -UseBasicParsing
        $sums = (Invoke-WebRequest "$base/SHASUMS256.txt" -UseBasicParsing).Content -split "`n"
        $line = $sums | Where-Object { $_ -match "\s$([regex]::Escape($name))\.zip$" } | Select-Object -First 1
        if ($line -eq $null) {
            throw "Node.js did not publish a checksum for $name.zip."
        }
        $expected = ($line -split "\s+")[0].ToLowerInvariant()
        $actual = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($actual -ne $expected) {
            throw "The Node.js download failed its checksum check."
        }

        Expand-Archive -LiteralPath $zip -DestinationPath $staging -Force
        if (Test-Path $dir) {
            Remove-Item -LiteralPath $dir -Recurse -Force
        }
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        Get-ChildItem -LiteralPath (Join-Path $staging $name) -Force | Move-Item -Destination $dir -Force
    } finally {
        $ProgressPreference = $previous
        if ($zip) {
            Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue
        }
        if ($staging) {
            Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    return $dir
}

function Ensure-Node {
    $node = Get-Command node -ErrorAction SilentlyContinue
    if (-not $node) {
        $dir = Install-PortableNode
        $env:PATH = "$dir;$env:PATH"
        $node = Get-Command node -ErrorAction SilentlyContinue
    }
    if (-not $node) {
        throw "Node.js could not be installed."
    }

    $env:COREPACK_ENABLE_DOWNLOAD_PROMPT = "0"
    $pnpmDir = Join-Path $env:LOCALAPPDATA "VencordPnpm"
    if (Test-Path (Join-Path $pnpmDir "pnpm.cmd")) {
        $env:PATH = "$pnpmDir;$env:PATH"
    }
    if (Get-Command pnpm -ErrorAction SilentlyContinue) {
        return
    }

    $nodeDir = Split-Path -Parent $node.Source
    $corepack = Join-Path $nodeDir "corepack.cmd"
    if (Test-Path $corepack) {
        try { & $corepack enable | Out-Null } catch { }
    } else {
        $corepackJs = Join-Path $nodeDir "node_modules\corepack\dist\corepack.js"
        if (Test-Path $corepackJs) {
            try { & (Join-Path $nodeDir "node.exe") $corepackJs enable | Out-Null } catch { }
        }
    }

    if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
        $npm = Join-Path $nodeDir "npm.cmd"
        if (Test-Path $npm) {
            New-Item -ItemType Directory -Path $pnpmDir -Force | Out-Null
            $env:npm_config_prefix = $pnpmDir
            $previousEap = $ErrorActionPreference
            $ErrorActionPreference = "Continue"
            try {
                $npmOutput = & $npm install -g pnpm@12 --no-fund --no-audit --loglevel=error 2>&1
                $npmCode = $LASTEXITCODE
            } finally {
                $ErrorActionPreference = $previousEap
            }
            if ($npmCode -ne 0) {
                throw "Could not install pnpm: $npmOutput"
            }
            $env:PATH = "$pnpmDir;$env:PATH"
        }
    }
}
Ensure-Node
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
    throw "Node.js could not be installed."
}
$nodeDir = Split-Path -Parent $node.Source
Write-Output $nodeDir
$pnpm = Get-Command pnpm -ErrorAction SilentlyContinue
if ($pnpm) {
    $pnpmDir = Split-Path -Parent $pnpm.Source
    if ($pnpmDir -ne $nodeDir) {
        Write-Output $pnpmDir
    }
}