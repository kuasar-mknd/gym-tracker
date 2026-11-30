<?php

declare(strict_types=1);

namespace Tests\Support;

use App\Models\Admin;
use Filament\Actions\EditAction;
use Filament\Facades\Filament;
use Filament\Panel;
use LogicException;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\PermissionRegistrar;

/**
 * Scaffolding shared by every Filament panel test.
 *
 * Three things are needed before a Filament page can be mounted through
 * Livewire::test() in this application:
 *
 * 1. an Admin authenticated on the 'admin' guard (the panel's authGuard),
 * 2. the Shield permissions the resource policies check — the super_admin role
 *    is NOT a gate bypass here (config/filament-shield.php has
 *    super_admin.define_via_gate = false), so the permissions must really exist
 *    on the 'admin' guard and be granted,
 * 3. the 'admin' panel set as the current panel, because no panel middleware
 *    runs when a page component is mounted directly.
 */
final class FilamentAdminPanel
{
    /**
     * Create an Admin holding the given Shield permissions on the 'admin' guard
     * and make the 'admin' panel current.
     *
     * @param  array<int, string>  $permissions  e.g. ['ViewAny:User', 'Create:User']
     * @param  bool  $avecLaDoubleAuthentification  faux : l'administrateur qui n'a pas encore enrôlé son application (#2353)
     */
    public static function admin(array $permissions = [], bool $avecLaDoubleAuthentification = true): Admin
    {
        app(PermissionRegistrar::class)->forgetCachedPermissions();

        $admin = $avecLaDoubleAuthentification
            ? Admin::factory()->create()
            : Admin::factory()->sansDoubleAuthentification()->create();

        foreach ($permissions as $permission) {
            Permission::findOrCreate($permission, 'admin');
        }

        if ($permissions !== []) {
            $admin->givePermissionTo($permissions);
        }

        Filament::setCurrentPanel('admin');

        self::ouvrirLActionDeModificationDeLaTable();

        return $admin;
    }

    /**
     * Depuis Filament 5.12.1, une action dont le seul effet est un lien (la
     * modification d'une rangée, quand la ressource a une page de
     * modification) ne se monte plus par Livewire. Dans le panneau, ce bouton
     * est donc un lien, jamais une fenêtre.
     *
     * Les tests de la table qui appellent `callAction(TestAction::make('edit')
     * ->table(...))` éprouvent la règle d'écriture que ce chemin partagerait
     * avec la page de modification, au cas où une ressource rouvrirait une
     * fenêtre. Cette ouverture n'existe que sous test : la production garde le
     * lien, et `ActionDeModificationDeLaTableLienTest` le démontre.
     */
    public static function ouvrirLActionDeModificationDeLaTable(): void
    {
        EditAction::configureUsing(fn (EditAction $action): EditAction => $action->livewireClickHandlerEnabled());
    }

    /**
     * Le panneau 'admin'. Depuis Filament 5.11.1, la façade type `getPanel()`
     * comme nullable : un identifiant inconnu rend null.
     */
    public static function panel(): Panel
    {
        return Filament::getPanel('admin') ?? throw new LogicException("Le panneau 'admin' n'est pas enregistré.");
    }

    /**
     * The full CRUD permission set Shield generates for a resource model.
     *
     * @return array<int, string>
     */
    public static function crudPermissions(string $model): array
    {
        return [
            "ViewAny:{$model}",
            "View:{$model}",
            "Create:{$model}",
            "Update:{$model}",
            "Delete:{$model}",
            "DeleteAny:{$model}",
        ];
    }
}
