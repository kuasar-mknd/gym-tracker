<?php

declare(strict_types=1);

namespace App\Http\Middleware;

use Illuminate\Http\Request;
use Spatie\Csp\AddCspHeaders;
use Symfony\Component\HttpFoundation\Response;

class ConditionalCspHeaders extends AddCspHeaders
{
    #[\Override]
    public function handle(Request $request, \Closure $next, ?string $customPreset = null): Response
    {
        /** @var string $path */
        $path = config('pulse.path', 'backoffice/pulse');

        // Les routes Pulse ont leur propre middleware CSP, déclaré dans
        // config/pulse.php avec un preset à elles : on saute donc la CSP
        // globale, et elle seule — c'est l'instance sans preset.
        $reponse = $request->is($path.'*') && $customPreset === null
            ? $next($request)
            : parent::handle($request, $next, $customPreset);

        throw_unless($reponse instanceof Response, \UnexpectedValueException::class, 'Le pipeline doit rendre une réponse.');

        return $reponse;
    }
}
