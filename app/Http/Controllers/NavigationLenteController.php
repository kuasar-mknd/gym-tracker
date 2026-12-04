<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Http\Requests\NavigationLenteStoreRequest;
use App\Models\NavigationLente;
use App\Support\AppareilDeLAgent;
use Illuminate\Http\Response;

/**
 * Le point de collecte des navigations lentes : la page rapporte, ici on
 * garde, le panneau lit. Rien ne repart chez un tiers, et ni l'adresse IP ni
 * l'en-tête `User-Agent` ne sont écrits : de celui-ci ne reste que la famille
 * du navigateur et du système (`AppareilDeLAgent`). Le plafond par compte, par
 * adresse et global est celui du limiteur de la route
 * (`NavigationLente::LIMITEUR`).
 */
class NavigationLenteController extends Controller
{
    public function store(NavigationLenteStoreRequest $request): Response
    {
        NavigationLente::query()->create([
            ...$request->validated(),
            'user_id' => $this->user()->id,
            'appareil' => AppareilDeLAgent::decrire($request->userAgent()),
        ]);

        return response()->noContent();
    }
}
