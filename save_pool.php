<?php
/**
 * PROTOCOLO MACONDO - PUENTE DE PERSISTENCIA MULTI-ESTADO
 * Ubicación: Raíz / save_pool.php
 */

header("Content-Type: application/json; charset=utf-8");
header("Cache-Control: no-store, no-cache, must-revalidate");
header("Access-Control-Allow-Origin: *");
header("Access-Control-Allow-Methods: POST, OPTIONS");
header("Access-Control-Allow-Headers: Content-Type, Accept, X-Target-File");

// Responder preflight CORS sin error 405
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(["error" => "METODO_NO_PERMITIDO"]);
    exit;
}

$jsonCarga = file_get_contents('php://input');
if ($jsonCarga === false || trim($jsonCarga) === '') {
    http_response_code(400);
    echo json_encode(["error" => "BUFFER_VACIO"]);
    exit;
}

$datosValidados = json_decode($jsonCarga, true);
if (json_last_error() !== JSON_ERROR_NONE || !is_array($datosValidados)) {
    http_response_code(400);
    echo json_encode([
        "error" => "JSON_INVALIDO",
        "mensaje" => json_last_error_msg()
    ]);
    exit;
}

// Lista blanca estricta de archivos JSON del ecosistema Macondo
$archivosPermitidos = [
    'pool_pedidos.json',
    'transito_pedidos.json',
    'finalizados_pedidos.json',
    'historial_pedidos.json',
    'cedulas_registro.json'
];

$archivoFiltro = isset($_SERVER['HTTP_X_TARGET_FILE'])
    ? basename(trim($_SERVER['HTTP_X_TARGET_FILE']))
    : 'pool_pedidos.json';

if (!in_array($archivoFiltro, $archivosPermitidos, true)) {
    http_response_code(400);
    echo json_encode([
        "error" => "DESTINO_NO_AUTORIZADO",
        "archivo_solicitado" => $archivoFiltro
    ]);
    exit;
}

$rutaFisica = __DIR__ . DIRECTORY_SEPARATOR . $archivoFiltro;

// Preservar estructura de objeto JSON {} incluso cuando el diccionario queda vacío
$flagsCodificacion = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES;
if (empty($datosValidados)) {
    $flagsCodificacion |= JSON_FORCE_OBJECT;
}

$jsonFormateado = json_encode($datosValidados, $flagsCodificacion);
if ($jsonFormateado === false) {
    http_response_code(500);
    echo json_encode(["error" => "ERROR_SERIALIZACION_JSON"]);
    exit;
}

// Escritura atómica con bloqueo exclusivo (LOCK_EX)
$resultado = file_put_contents($rutaFisica, $jsonFormateado, LOCK_EX);

if ($resultado === false) {
    http_response_code(500);
    echo json_encode([
        "error" => "PERMISOS_DENEGADOS",
        "archivo" => $archivoFiltro
    ]);
    exit;
}

http_response_code(200);
echo json_encode([
    "status" => "SINCRONIZADO_OK",
    "archivo" => $archivoFiltro,
    "bytes" => $resultado,
    "timestamp" => time()
]);
exit;