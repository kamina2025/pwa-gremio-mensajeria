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

$data = json_decode(file_get_contents('php://input'), true);

if (!$data || (!isset($data['id']) && !isset($data['ssc']))) {
    http_response_code(400);
    echo json_encode(['error' => 'Identificador de parada no proporcionado']);
    exit;
}

if (!isset($data['lat'], $data['lng']) && !isset($data['latitud'], $data['longitud'])) {
    http_response_code(400);
    echo json_encode(['error' => 'Coordenadas geográficas no proporcionadas']);
    exit;
}

$paradaId  = trim((string)($data['id'] ?? $data['ssc']));
$ssc       = trim((string)($data['ssc'] ?? $paradaId));
$latitud   = (float)($data['lat'] ?? $data['latitud']);
$longitud  = (float)($data['lng'] ?? $data['longitud']);
$direccion = $data['direccion'] ?? null;

$archivoTransito = dirname(__DIR__, 2) . '/backent/transito_pedidos.json';
if (!is_dir(dirname($archivoTransito))) {
    mkdir(dirname($archivoTransito), 0755, true);
}

$fp = fopen($archivoTransito, 'c+');
if (!$fp || !flock($fp, LOCK_EX)) {
    http_response_code(500);
    echo json_encode(['error' => 'No se pudo bloquear el archivo de tránsito']);
    exit;
}

$contenido = stream_get_contents($fp);
$paradas = json_decode($contenido, true);
if (!is_array($paradas)) $paradas = [];

$actualizado = false;
foreach ($paradas as $key => &$item) {
    if (!is_array($item)) continue;
    $idCur = trim((string)($item['id'] ?? ($item['ssc'] ?? $key)));
    if ($idCur === $paradaId || $idCur === $ssc) {
        $item['lat'] = $latitud;
        $item['lng'] = $longitud;
        $item['latitud'] = $latitud;
        $item['longitud'] = $longitud;
        if ($direccion !== null) $item['direccion'] = $direccion;
        $item['updated_at'] = date('c');
        $actualizado = true;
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
ftruncate($fp, 0);
rewind($fp);
fwrite($fp, json_encode($paradas, $flags));
fflush($fp);
flock($fp, LOCK_UN);
fclose($fp);

echo json_encode([
    'success' => true,
    'message' => 'Ubicación de parada actualizada en backent/transito_pedidos.json'
]);