<?php
declare(strict_types=1);

namespace NovaHosting\Http;

final class Router
{
    /** @var array<int, array{method: string, path: string, handler: callable}> */
    private array $routes = [];

    public function add(string $method, string $path, callable $handler): void
    {
        $this->routes[] = [
            'method' => strtoupper($method),
            'path' => $path,
            'handler' => $handler,
        ];
    }

    public function dispatch(string $method, string $uriPath): void
    {
        $upperMethod = strtoupper($method);
        $matchMethod = $upperMethod === 'HEAD' ? 'GET' : $upperMethod;
        foreach ($this->routes as $route) {
            if ($route['method'] !== $matchMethod) {
                continue;
            }
            $pattern = preg_replace('#\{([a-zA-Z0-9_]+)\}#', '(?P<$1>[^/]+)', $route['path']);
            $regex = '#^' . $pattern . '$#';
            if (preg_match($regex, $uriPath, $matches) === 1) {
                $params = [];
                foreach ($matches as $k => $v) {
                    if (is_string($k)) {
                        $params[$k] = $v;
                    }
                }
                if ($upperMethod === 'HEAD') {
                    ob_start();
                    ($route['handler'])($params);
                    ob_end_clean();
                } else {
                    ($route['handler'])($params);
                }
                return;
            }
        }

        if (str_starts_with($uriPath, '/api/')) {
            self::json(['error' => 'Endpoint not found.'], 404);
            return;
        }
        http_response_code(404);
        echo '<!doctype html><html><body style="font-family:sans-serif;padding:2rem;"><h1>404 Not Found</h1><p><a href="/">Return to NOVA Hosting</a></p></body></html>';
    }

    public static function json(array $payload, int $status = 200): void
    {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    }

    public static function jsonBody(): array
    {
        $raw = file_get_contents('php://input') ?: '';
        $decoded = json_decode($raw, true);
        return is_array($decoded) ? $decoded : [];
    }

    public static function escape(string $value): string
    {
        return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    }
}
