<?php

declare(strict_types=1);

use App\Http\Requests\DeleteUserRequest;

it('ne donne aucun chemin vers un mot de passe quand la requete n a pas de compte', function (): void {
    $requete = new DeleteUserRequest();
    $requete->setUserResolver(fn (): null => null);
    $chemin = new ReflectionMethod($requete, 'cheminVersUnMotDePasse');

    expect($chemin->invoke($requete))->toBeNull();
});
