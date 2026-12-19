<?php
/**
 * PROTOCOLO MACONDO - ACTUALIZACIÓN DE COORDENADAS DE PARADA EN PLANILLA
 * Ubicación: api/planillas/actualizar-parada.php
 */

header('Content-Type: application/json; charset=utf-8');
header("Access-Control-Allow-Origin: *");
header("Access-Control-Allow-Methods: POST, OPTIONS");
header("Access-Control-Allow-Headers: Content-Type");

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['error' => 'Método no permitido. Use POST.']);
    exit;
}

$data = json_decode(file_get_contents('php://input'), true);

if (!is_array($data) || (!isset($data['id']) && !isset($data['ssc']))) {
    http_response_code(400);
    echo json_encode(['error' => 'Identificador de parada no proporcionado']);
    exit;
}

$rawLat = $data['lat'] ?? ($data['latitud'] ?? null);
$rawLng = $data['lng'] ?? ($data['longitud'] ?? null);

if (!is_numeric($rawLat) \vert{}\vert{} !is_numeric($rawLng)) {
    http_response_code(400);
    echo json_encode(['error' => 'Coordenadas geográficas inválidas o no proporcionadas']);
    exit;
}

$paradaId  = trim((string)($data['id'] ?? $data['ssc']));$ssc       = trim((string)($data['ssc'] ?? $paradaId));
$latitud   = (float)$rawLat;
$longitud  = (float)$rawLng;
$direccion = isset($data['direccion']) ? (string)$data['direccion'] : null;

$archivoTransito = dirname(__DIR__, 2) . '/backent/transito_pedidos.json';
if (!is_dir(dirname($archivoTransito))) {
    mkdir(dirname($archivoTransito), 0755, true);
}

$fp = fopen($archivoTransito, 'c+');
if (!$fp \vert{}\vert{} !flock($fp, LOCK_EX)) {
    if ($fp) fclose($fp);
    http_response_code(500);
    echo json_encode(['error' => 'No se pudo bloquear el archivo de tránsito']);
    exit;
}

$contenido = stream_get_contents($fp);
$paradas = json_decode($contenido, true);
if (!is_array($paradas))$paradas = [];

$actualizado = false;
foreach ($paradas as $key => &$item) {
    if (!is_array($item)) continue;
    $idCur = trim((string)($item['id'] ?? ($item['ssc'] ?? $key)));
    if ($idCur ===$paradaId || $idCur ===$ssc) {
        $item['lat'] =$latitud;
        $item['lng'] =$longitud;
        $item['latitud'] =$latitud;
        $item['longitud'] =$longitud;
        if ($direccion !== null) $item['direccion'] =$direccion;
        $item['updated_at'] = date('c');$actualizado = true;
        break;
    }
}
unset($item);

if (!$actualizado) {
    $paradas[$paradaId] = [
        'id' => $paradaId,
        'ssc' => $ssc,
        'lat' => $latitud,
        'lng' => $longitud,
        'latitud' => $latitud,
        'longitud' => $longitud,
        'direccion' => $direccion,
        'updated_at' => date('c')
    ];
}

$flags = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT;
$jsonFinal = json_encode($paradas,$flags);
if ($jsonFinal === false) {
    flock($fp, LOCK_UN);
    fclose($fp);
    http_response_code(500);
    echo json_encode(['error' => 'Error al serializar JSON de paradas']);
    exit;
}

ftruncate($fp, 0);
rewind($fp);$escrito = fwrite($fp,$jsonFinal);
fflush($fp);
flock($fp, LOCK_UN);
fclose($fp);

if ($escrito === false) {
    http_response_code(500);
    echo json_encode(['error' => 'Error al escribir transito_pedidos.json']);
    exit;
}

echo json_encode([
    'success' => true,
    'message' => 'Ubicación de parada actualizada en backent/transito_pedidos.json'
]);