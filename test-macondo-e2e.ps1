# ==============================================================================
# PROTOCOLO MACONDO - SUITE DE VERIFICACION E2E (BACKEND PHP + MODULOS PWA)
# Ubicacion: Raiz / test-macondo-e2e.ps1
# ==============================================================================

param(
    [string]$BaseUrl = "http://localhost/pwa-gremio-mensajeria",
    [string]$RutaProyecto = $PSScriptRoot
)

if ([string]::IsNullOrWhiteSpace($RutaProyecto)) {
    $RutaProyecto = (Get-Location).Path
}

$ErrorActionPreference = "Stop"
$TotalPruebas = 0
$PruebasExitosas = 0
$PruebasFallidas = 0

function Registrar-Resultado {
    param([string]$Nombre, [bool]$Exito, [string]$Detalle = "")
    $script:TotalPruebas++
    if ($Exito) {
        $script:PruebasExitosas++
        Write-Host "[PASS] $Nombre" -ForegroundColor Green
        if ($Detalle) { Write-Host "       -> $Detalle" -ForegroundColor DarkGray }
    } else {
        $script:PruebasFallidas++
        Write-Host "[FAIL] $Nombre" -ForegroundColor Red
        if ($Detalle) { Write-Host "       -> $Detalle" -ForegroundColor Yellow }
    }
}

Write-Host ""
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host " INICIANDO AUDITORIA OPERATIVA E2E - PROTOCOLO MACONDO" -ForegroundColor Cyan
Write-Host " Endpoint: $BaseUrl" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host ""

# ------------------------------------------------------------------------------
# PRUEBA 1: PREFLIGHT CORS (OPTIONS) EN SAVE_POOL.PHP Y API.PHP
# ------------------------------------------------------------------------------
try {
    $respOptSave = Invoke-WebRequest -Uri "$BaseUrl/save_pool.php" -Method Options -UseBasicParsing
    $okSave = ($respOptSave.StatusCode -eq 204 -or $respOptSave.StatusCode -eq 200)
    Registrar-Resultado "1A. CORS Preflight (OPTIONS) en save_pool.php" $okSave "HTTP $($respOptSave.StatusCode)"
} catch {
    Registrar-Resultado "1A. CORS Preflight (OPTIONS) en save_pool.php" $false $_.Exception.Message
}

try {
    $respOptApi = Invoke-WebRequest -Uri "$BaseUrl/api.php" -Method Options -UseBasicParsing
    $okApi = ($respOptApi.StatusCode -eq 204 -or $respOptApi.StatusCode -eq 200)
    Registrar-Resultado "1B. CORS Preflight (OPTIONS) en api.php" $okApi "HTTP $($respOptApi.StatusCode)"
} catch {
    Registrar-Resultado "1B. CORS Preflight (OPTIONS) en api.php" $false $_.Exception.Message
}

# ------------------------------------------------------------------------------
# PRUEBA 2: SEGURIDAD LISTA BLANCA EN SAVE_POOL.PHP (EVITAR SOBRESCRITURA)
# ------------------------------------------------------------------------------
try {
    $headersInvalidos = @{ "X-Target-File" = "archivo_no_autorizado.json" }
    $null = Invoke-RestMethod -Uri "$BaseUrl/save_pool.php" -Method Post -Headers $headersInvalidos -ContentType "application/json" -Body '{"test":1}'
    Registrar-Resultado "2A. Bloqueo de destino no autorizado en save_pool.php" $false "El servidor permitio escribir un archivo fuera de la lista blanca"
} catch {
    $statusCode = 0
    if ($_.Exception.Response) {
        $statusCode = [int]$_.Exception.Response.StatusCode
    }
    $okBloqueo = ($statusCode -eq 400)
    Registrar-Resultado "2A. Bloqueo de destino no autorizado en save_pool.php" $okBloqueo "Rechazado correctamente con HTTP $statusCode"
}

$archivoCedulas = Join-Path $RutaProyecto "cedulas_registro.json"
$backupCedulas = if (Test-Path $archivoCedulas) { Get-Content $archivoCedulas -Raw } else { $null }

try {
    $headersCedula = @{ "X-Target-File" = "cedulas_registro.json" }
    $payloadCedula = '{"TEST_MCN_001":{"nombre":"Bodega Test","estado":"ACTIVA"}}'
    $respCedula = Invoke-RestMethod -Uri "$BaseUrl/save_pool.php" -Method Post -Headers $headersCedula -ContentType "application/json" -Body $payloadCedula
    $okCedula = ($respCedula.status -eq "SINCRONIZADO_OK" -and $respCedula.archivo -eq "cedulas_registro.json")
    Registrar-Resultado "2B. Escritura multi-archivo (cedulas_registro.json) en save_pool.php" $okCedula "Bytes escritos: $($respCedula.bytes)"
} catch {
    Registrar-Resultado "2B. Escritura multi-archivo (cedulas_registro.json) en save_pool.php" $false $_.Exception.Message
} finally {
    if ($null -ne $backupCedulas) {
        Set-Content -Path $archivoCedulas -Value $backupCedulas -NoNewline
    } elseif (Test-Path $archivoCedulas) {
        Remove-Item $archivoCedulas -Force
    }
}

# ------------------------------------------------------------------------------
# PRUEBA 3: FLUJO OPERATIVO DE PARADAS EN API.PHP (CREAR -> LEER -> MUTAR -> BORRAR)
# ------------------------------------------------------------------------------
$idPrueba = "TEST-SSC-998877"
$nombreUtf8 = "Mar" + [char]0x00ED + "a Jos" + [char]0x00E9 + " Pe" + [char]0x00F1 + "a"
$archivoTransito = Join-Path $RutaProyecto "transito_pedidos.json"
$backupTransito = if (Test-Path $archivoTransito) { Get-Content $archivoTransito -Raw } else { $null }

try {
    $bodyCrear = @{
        id = $idPrueba
        ssc = $idPrueba
        destinatario = $nombreUtf8
        direccion = "Calle 5 # 10-20 Torre B, Cali"
        telefono = "3158806722"
        zona = "OCCIDENTE"
        estado = "ASIGNADO"
    } | ConvertTo-Json -Compress

    $bytesUtf8 = [System.Text.Encoding]::UTF8.GetBytes($bodyCrear)
    $respCrear = Invoke-RestMethod -Uri "$BaseUrl/api.php?action=actualizar_parada" -Method Post -ContentType "application/json; charset=utf-8" -Body $bytesUtf8
    Registrar-Resultado "3A. Ingestion de parada en api.php (actualizar_parada)" ($respCrear.status -eq "success") "ID registrado: $($respCrear.parada.id)"

    $respLeer = Invoke-RestMethod -Uri "$BaseUrl/api.php?action=obtener_paradas" -Method Get
    $paradaEncontrada = $respLeer.data | Where-Object { $_.id -eq $idPrueba }
    $okLeer = ($null -ne $paradaEncontrada -and $paradaEncontrada.destinatario -eq $nombreUtf8)
    Registrar-Resultado "3B. Lectura y preservacion UTF-8 (obtener_paradas)" $okLeer "Destinatario: $($paradaEncontrada.destinatario)"

    $bodyMutar = @{
        id = $idPrueba
        estado = "FINALIZADO"
        status = "finalizado"
    } | ConvertTo-Json -Compress
    $respMutar = Invoke-RestMethod -Uri "$BaseUrl/api.php?action=mutar_estado" -Method Post -ContentType "application/json" -Body $bodyMutar
    Registrar-Resultado "3C. Transicion de maquina de estados (mutar_estado)" ($respMutar.parada.estado -eq "FINALIZADO") "Estado actual: $($respMutar.parada.estado)"

    $respBorrar = Invoke-RestMethod -Uri "$BaseUrl/api.php?action=eliminar_parada&id=$idPrueba" -Method Delete
    Registrar-Resultado "3D. Limpieza de parada (eliminar_parada)" ($respBorrar.status -eq "success") $respBorrar.message
} catch {
    Registrar-Resultado "3. Flujo CRUD de paradas en api.php" $false $_.Exception.Message
} finally {
    if ($null -ne $backupTransito) {
        Set-Content -Path $archivoTransito -Value $backupTransito -NoNewline
    }
}

# ------------------------------------------------------------------------------
# PRUEBA 4: CONECTIVIDAD IA CLOUD / DEGRADACION CONTROLADA (OPTIMIZAR_IA_CLOUD)
# ------------------------------------------------------------------------------
try {
    $bodyIA = @{
        lote = @(
            @{ id = "PNT-01"; direccion = "Calle 5 # 10-20, Cali"; carga = "Medicamentos" },
            @{ id = "PNT-02"; direccion = "Avenida 6N # 25-10, Cali"; carga = "Medicamentos" }
        )
    } | ConvertTo-Json -Depth 4 -Compress

    $respIA = Invoke-RestMethod -Uri "$BaseUrl/api.php?action=optimizar_ia_cloud" -Method Post -ContentType "application/json" -Body $bodyIA
    $okIA = ($respIA.status -eq "success" -and $respIA.lote_optimizado.Count -eq 2)
    $modoIA = if ($respIA.modelo) { "Cloud ($($respIA.modelo))" } else { "Fallback ($($respIA.nodo))" }
    Registrar-Resultado "4. Motor de enrutamiento IA / Fallback (optimizar_ia_cloud)" $okIA "Modo activo: $modoIA"
} catch {
    Registrar-Resultado "4. Motor de enrutamiento IA / Fallback (optimizar_ia_cloud)" $false $_.Exception.Message
}

# ------------------------------------------------------------------------------
# PRUEBA 5: VERIFICACION DE FIRMAS REFACTORIZADAS EN MODULOS JS LOCALES
# ------------------------------------------------------------------------------
$verificacionesJS = @(
    @{ Archivo = "pwa-mensajero\modulos\importer\normalizador.js"; Patron = "\(\?:#\|PNT-\)\+"; Desc = "Regex segura de prefijos SSC en normalizador.js" },
    @{ Archivo = "pwa-mensajero\modulos\importer\parser-payload.js"; Patron = "guardarActualSiValido"; Desc = "Soporte multi-parada en parser-payload.js" },
    @{ Archivo = "pwa-mensajero\modulos\mapa\zonificacion\estandar-zonas.js"; Patron = '"OCCIDENTE"\s*:\s*"OESTE"'; Desc = "Alias regional OCCIDENTE->OESTE en estandar-zonas.js" },
    @{ Archivo = "pwa-mensajero\modulos\image-processor.js"; Patron = "willReadFrequently:\s*true"; Desc = "Optimizacion Canvas CPU en image-processor.js" },
    @{ Archivo = "pwa-mensajero\modulos\db\indexed-store.js"; Patron = "request\.onblocked"; Desc = "Manejo de bloqueos multi-pestana en indexed-store.js" },
    @{ Archivo = "pwa-mensajero\modulos\mensajero-persistencia.js"; Patron = 'ENDPOINT_POOL\s*=\s*"\.\./pool_pedidos\.json"'; Desc = "Ruta corregida de pool_pedidos.json en mensajero-persistencia.js" }
)

foreach ($v in $verificacionesJS) {
    $rutaCompleta = Join-Path $RutaProyecto $v.Archivo
    if (Test-Path $rutaCompleta) {
        $contenido = Get-Content $rutaCompleta -Raw
        $coincide = $contenido -match $v.Patron
        Registrar-Resultado "5. Codigo aplicado: $($v.Desc)" $coincide $v.Archivo
    } else {
        Registrar-Resultado "5. Codigo aplicado: $($v.Desc)" $false "Archivo no encontrado: $rutaCompleta"
    }
}

# ------------------------------------------------------------------------------
# RESUMEN FINAL
# ------------------------------------------------------------------------------
Write-Host ""
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host " RESUMEN DE AUDITORIA: $PruebasExitosas / $TotalPruebas PRUEBAS EXITOSAS" -ForegroundColor $(if ($PruebasFallidas -eq 0) { "Green" } else { "Yellow" })
if ($PruebasFallidas -gt 0) {
    Write-Host " ATENCION: $PruebasFallidas prueba(s) requieren revision." -ForegroundColor Red
}
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host ""
