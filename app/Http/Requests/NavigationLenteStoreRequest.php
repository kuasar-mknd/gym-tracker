<?php

declare(strict_types=1);

namespace App\Http\Requests;

use App\Models\NavigationLente;
use App\Support\PagesConnues;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class NavigationLenteStoreRequest extends FormRequest
{
    /**
     * La requête ne vérifie que la connexion, comme celle des erreurs du
     * navigateur : le refus est rendu en 404 par bootstrap/app.php.
     */
    public function authorize(): bool
    {
        return $this->user() !== null;
    }

    /**
     * Rien de libre : les pages sont celles de l'application
     * (`PagesConnues`), le type et la connexion un vocabulaire fermé, le
     * reste des nombres entiers (`integer:strict`, la forme qu'envoie la
     * page) ou des booléens (`boolean:strict`). Une durée sous
     * `NavigationLente::SEUIL_EN_MS` n'est pas une navigation lente, et au-delà
     * de `DUREE_MAX_EN_MS` c'est un onglet endormi : l'une et l'autre sont
     * refusées (422), sans rien écrire. L'appareil ne vient pas du corps : le
     * contrôleur le tire de l'en-tête.
     *
     * @return array<string, list<\Illuminate\Validation\Rules\In|string>>
     */
    public function rules(): array
    {
        $phase = ['nullable', 'integer:strict', 'min:0', 'max:'.NavigationLente::DUREE_MAX_EN_MS];

        return [
            'type' => ['required', 'string', Rule::in(NavigationLente::TYPES)],
            'destination' => ['required', 'string', Rule::in(PagesConnues::noms())],
            'origine' => ['nullable', 'string', Rule::in(PagesConnues::noms())],
            'duree_ms' => ['required', 'integer:strict', 'min:'.NavigationLente::SEUIL_EN_MS, 'max:'.NavigationLente::DUREE_MAX_EN_MS],
            'attente_du_worker_ms' => $phase,
            'connexion_ms' => $phase,
            'reponse_du_serveur_ms' => $phase,
            'temps_du_serveur_ms' => $phase,
            'avant_affichage_ms' => $phase,
            'fichiers' => ['required', 'integer:strict', 'min:0', 'max:65535'],
            'fichiers_ms' => $phase,
            'premier_passage' => ['required', 'boolean:strict'],
            'seance_en_cours' => ['required', 'boolean:strict'],
            'worker_controle' => ['required', 'boolean:strict'],
            'installee' => ['required', 'boolean:strict'],
            'reseau' => ['nullable', 'string', Rule::in(NavigationLente::TYPES_DE_CONNEXION)],
        ];
    }
}
