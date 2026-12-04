<?php

declare(strict_types=1);

namespace App\Providers;

use App\Http\Middleware\ExigeLaDoubleAuthentificationDuPanneau;
use App\Http\Middleware\IpWhitelist;
use App\Http\Middleware\OuvreLaSession;
use App\Models\Admin;
use App\Models\BodyMeasurement;
use App\Models\BodyPartMeasurement;
use App\Models\ErreurNavigateur;
use App\Models\NavigationLente;
use App\Models\Set;
use App\Models\User;
use App\Models\Workout;
use App\Services\StreakService;
use App\Support\AssuranceDuSecondFacteur;
use App\Support\BaseDeDonnees\ConnexionMariaDb;
use App\Support\BaseDeDonnees\ConnexionMySql;
use App\Support\ConnexionSociale\FournisseurApple;
use App\Support\Courriels\GestionnaireDesCourriels;
use App\Support\Journaux\GestionnaireDesJournaux;
use App\Support\LiensDesCourriels;
use App\Support\Sessions\GestionnaireDesSessions;
use App\Support\VerificateurDeMotsDePasseDivulgues;
use Closure;
use Illuminate\Auth\Notifications\ResetPassword;
use Illuminate\Auth\Notifications\VerifyEmail;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Contracts\Auth\Authenticatable;
use Illuminate\Contracts\Validation\UncompromisedVerifier;
use Illuminate\Cookie\Middleware\EncryptCookies;
use Illuminate\Database\Connection;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Foundation\Application;
use Illuminate\Http\Client\Factory as HttpFactory;
use Illuminate\Http\Request;
use Illuminate\Http\Response as HttpResponse;
use Illuminate\Log\LogManager;
use Illuminate\Mail\MailManager;
use Illuminate\Session\Middleware\StartSession;
use Illuminate\Session\SessionManager;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;
use Illuminate\Validation\Rules\Password;
use Illuminate\Validation\ValidationException;
use Livewire\Features\SupportFileUploads\FilePreviewController;
use PDO;
use RuntimeException;
use SocialiteProviders\Manager\SocialiteWasCalled;
use Spatie\Backup\Events\BackupManifestWasCreated;
use Spatie\Backup\Events\DumpingDatabase;
use Spatie\DbDumper\Databases\MySql;
use Spatie\Permission\Models\Role;

final class AppServiceProvider extends ServiceProvider
{
    /**
     * Les tables de Pulse, dont la colonne `key_hash` est générée par le serveur.
     *
     * @var list<string>
     */
    private const array TABLES_DE_PULSE = ['pulse_aggregates', 'pulse_entries', 'pulse_values'];

    #[\Override]
    public function register(): void
    {
        $this->app->singleton(\App\Services\GoalService::class);
        $this->app->singleton(\App\Services\AchievementService::class);
        $this->app->singleton(\App\Services\NotificationService::class);
        $this->app->singleton(\App\Services\PersonalRecordService::class);
        $this->refuserLesEnvoisDeFichiersDeLivewire();
        $this->taireLesValeursCiteesParLeServeurDeBase();
        $this->taireLesAdressesDansLesErreursDEnvoi();
        $this->taireLesAdressesDansLeJournalDeDernierRecours();
        $this->neJamaisFaireRenaitreUneSessionDetruite();
        $this->bornerLaRechercheDesMotsDePasseDivulgues();
        $this->fermerLesOutilsAUnAdministrateurSansDoubleAuthentification();

        if (config('app.env') === 'testing') {
            config(['telescope.enabled' => false]);
        }

        if (config('app.env') === 'local' && class_exists(\Laravel\Telescope\TelescopeServiceProvider::class)) {
            $this->app->register(\Laravel\Telescope\TelescopeServiceProvider::class);
            $this->app->register(\App\Providers\TelescopeServiceProvider::class);
        }
    }

    public function boot(): void
    {
        $this->registerAppleSocialiteDriver();
        $this->batirLesLiensDesCourrielsSurAppUrl();
        $this->refuserLesArchivesEnClair();
        $this->sauvegarderSansLesLignesDePulse();
        $this->ouvrirLesOutilsAuSuperAdministrateur();
        $this->garderLeNomDuRoleDuSuperAdministrateur();
        \BezhanSalleh\FilamentExceptions\Facades\FilamentExceptions::model(\App\Models\ExceptionEnregistree::class);
        \BezhanSalleh\FilamentExceptions\Facades\FilamentExceptions::recordUsing(
            static fn (\Throwable $exception): bool => app(\App\Support\AdmissionDesExceptions::class)->admet($exception),
        );
        $this->ouvrirLeLecteurDeJournaux();
        $this->plafonnerLaCollecteDesErreursDuNavigateur();
        $this->plafonnerLaCollecteDesNavigationsLentes();

        // Le nonce CSP n'est plus tiré ici mais à chaque requête, par
        // NonceCspParRequete : sous Octane, boot() ne tourne qu'une fois par
        // worker, et son nonce servait à tous les utilisateurs (#1904).

        // L'absence de Vite::prefetch est voulue.
        //
        // Il injectait un <link rel="prefetch"> pour chaque fichier du manifeste,
        // si bien que chaque page tirait tout le build en arrière-plan. Mesuré
        // sur /workouts : 141 requêtes pour 1350 Ko, dont 120 préchargements dont
        // la page n'avait pas besoin, contre les 21 qu'elle utilisait.
        //
        // Le service worker garde déjà la coquille de ce build — onze entrées
        // depuis #1814 — donc le préchargement rapportait une seconde copie de ce
        // que l'application s'était engagée à garder, et le reste par-dessus. Sur
        // un téléphone en données mobiles, c'est le paquet entier à chaque page.
        //
        // Ce qu'il achetait, c'était une première navigation instantanée vers
        // chaque page. Dans une application Inertia, une navigation ne demande
        // que le morceau de cette page, quelques dizaines de kilo-octets : on
        // dépensait donc des méga-octets pour économiser une petite requête — et
        // le service worker couvre les visites suivantes de toute manière.

        Model::shouldBeStrict(config('app.env') !== 'production');

        Password::defaults(function () {
            $rule = Password::min(8)->max(255);

            return config('app.env') === 'production'
                ? $rule->mixedCase()->uncompromised()
                : $rule;
        });

        $this->registerSetEvents();
        $this->registerWorkoutEvents();
        $this->registerMeasurementEvents();

        \Illuminate\Support\Facades\Event::listen(function (\Illuminate\Notifications\Events\NotificationSent $event): void {
            if ($event->notifiable instanceof \App\Models\User) {
                app(\App\Services\NotificationService::class)->clearCache($event->notifiable, $event->notification::class);
            }
        });

        $this->registerWebPushFailureLog();
        $this->registerWebPushClient();
    }

    /**
     * Les connexions mysql et mariadb taisent les valeurs que cite le texte
     * du serveur dans ses erreurs (#2032) ; `TexteDuServeurSansValeurs` dit
     * ce qui reste. Posé dans `register()`, avant qu'un fournisseur n'ouvre
     * une connexion. Le résolveur vit dans une propriété statique de Laravel,
     * mais ne capture rien : sous Octane, il sert toutes les requêtes d'un
     * worker sans rien garder de l'une à l'autre.
     */
    private function taireLesValeursCiteesParLeServeurDeBase(): void
    {
        Connection::resolverFor(
            'mysql',
            /** @param  array<string, mixed>  $configuration */
            static fn (PDO|Closure $pdo, string $base, string $prefixe, array $configuration): ConnexionMySql => new ConnexionMySql($pdo, $base, $prefixe, $configuration),
        );
        Connection::resolverFor(
            'mariadb',
            /** @param  array<string, mixed>  $configuration */
            static fn (PDO|Closure $pdo, string $base, string $prefixe, array $configuration): ConnexionMariaDb => new ConnexionMariaDb($pdo, $base, $prefixe, $configuration),
        );
    }

    /**
     * Une session détruite ne renaît pas de l'enregistrement de fin d'une
     * requête qui l'avait lue avant, et la réponse de cette requête ne pose
     * aucun cookie (#2088). Le magasin de chaque pilote est une
     * `SessionGardee`, que bâtit `GestionnaireDesSessions`, posé ici à la
     * place du gestionnaire de Laravel, par `extend()` comme celui des
     * courriels : le gestionnaire de Laravel, créé puis remplacé, n'a encore
     * servi à rien. Et toute pile qui demande `StartSession` au conteneur
     * reçoit `OuvreLaSession`, qui ne renvoie pas les cookies d'une session
     * détruite : la pile que Sanctum ouvre pour une requête de la page
     * l'écrit en dur. Une liaison simple, jamais un singleton : sous Octane,
     * chaque requête prend la sienne, avec son bocal à cookies.
     */
    private function neJamaisFaireRenaitreUneSessionDetruite(): void
    {
        $this->app->extend(
            'session',
            static fn (SessionManager $_gestionnaire, Application $application): GestionnaireDesSessions => new GestionnaireDesSessions($application),
        );

        $this->app->bind(StartSession::class, OuvreLaSession::class);
    }

    /**
     * Par `extend()` : le fournisseur de la validation est différé et
     * écraserait une liaison posée ici.
     */
    private function bornerLaRechercheDesMotsDePasseDivulgues(): void
    {
        $this->app->extend(
            UncompromisedVerifier::class,
            static fn (UncompromisedVerifier $_verificateur, Application $application): VerificateurDeMotsDePasseDivulgues => new VerificateurDeMotsDePasseDivulgues(
                $application->make(HttpFactory::class),
                VerificateurDeMotsDePasseDivulgues::DELAI_EN_SECONDES,
            ),
        );
    }

    /**
     * Les erreurs d'un envoi de courriel ne citent pas d'adresse (#2076) :
     * chaque courrielleur est un `CourrielleurQuiTaitLesAdresses`, que crée
     * `GestionnaireDesCourriels`, posé ici à la place du gestionnaire de
     * Laravel. Par `extend()` : le fournisseur des courriels de Laravel est
     * différé, et poserait le sien par-dessus une liaison faite ici. Le
     * gestionnaire de Laravel, créé puis remplacé, n'a encore servi à rien.
     */
    private function taireLesAdressesDansLesErreursDEnvoi(): void
    {
        $this->app->extend(
            'mail.manager',
            static fn (MailManager $_gestionnaire, Application $application): GestionnaireDesCourriels => new GestionnaireDesCourriels($application),
        );
    }

    /**
     * Le canal `emergency` n'est pas lu comme les autres : Laravel le bâtit
     * à la main, sans `tap`. `GestionnaireDesJournaux` y pose le masque des
     * adresses, par `extend()` comme le gestionnaire des courriels.
     */
    private function taireLesAdressesDansLeJournalDeDernierRecours(): void
    {
        $this->app->extend(
            'log',
            static fn (LogManager $_gestionnaire, Application $application): GestionnaireDesJournaux => new GestionnaireDesJournaux($application),
        );
    }

    /**
     * Les liens de réinitialisation et de vérification d'adresse se bâtissent
     * sur `APP_URL`, jamais sur l'hôte de la requête qui déclenche l'envoi.
     * `LiensDesCourriels` dit pourquoi, et comment la signature du lien de
     * vérification reste valide.
     */
    private function batirLesLiensDesCourrielsSurAppUrl(): void
    {
        ResetPassword::createUrlUsing(LiensDesCourriels::lienDeReinitialisation(...));
        VerifyEmail::createUrlUsing(LiensDesCourriels::lienDeVerification(...));
    }

    private function registerWebPushClient(): void
    {
        $this->app->when(\NotificationChannels\WebPush\WebPushChannel::class)
            ->needs(\Minishlink\WebPush\WebPush::class)
            ->give(function (Application $app): \Minishlink\WebPush\WebPush {
                $fournisseur = $app->getProvider(\NotificationChannels\WebPush\WebPushServiceProvider::class);

                /** @var array<string, array<string, string>> $authentification */
                $authentification = Closure::bind(
                    fn (): array => $this->webPushAuth(),
                    $fournisseur,
                    \NotificationChannels\WebPush\WebPushServiceProvider::class,
                )();

                $client = new \GuzzleHttp\Client([
                    'timeout' => 10,
                    'connect_timeout' => 5,
                    'allow_redirects' => false,
                ]);

                $reglage = config('webpush.automatic_padding');
                $remplissage = is_numeric($reglage) ? (int) $reglage : (bool) $reglage;

                return new \App\Support\WebPushBorne(config()->float('webpush.budget_secondes'), $authentification, [], $client, new \GuzzleHttp\Psr7\HttpFactory(), new \GuzzleHttp\Psr7\HttpFactory())
                    ->setReuseVAPIDHeaders(true)
                    ->setAutomaticPadding($remplissage);
            });
    }

    /**
     * Un push refusé laissait la tâche en succès et ne s'écrivait nulle part.
     *
     * Le canal demande à Apple ou à Google de délivrer, lit leur rapport, et
     * s'arrête là : `NotificationFailed` est bien émis, personne ne l'écoutait.
     * Un appareil pouvait donc cesser de recevoir pendant des semaines sans
     * qu'aucun journal, aucune trace et aucune alerte ne le disent — la panne
     * n'était pas difficile à diagnostiquer, elle était invisible.
     *
     * Le journal seulement, jamais la base : chaque écriture SQL coûte de
     * 350 ms à 1,7 s en production, et un abonnement mort en produit une par envoi.
     * Le point de terminaison est réduit à son hôte, parce que l'URL entière est
     * une capacité : qui la détient peut écrire à l'appareil. La raison aussi :
     * pour un échec de transport, le message de Guzzle se termine par `for <uri>`,
     * chemin secret compris.
     */
    private function registerWebPushFailureLog(): void
    {
        \Illuminate\Support\Facades\Event::listen(function (\NotificationChannels\WebPush\Events\NotificationFailed $event): void {
            $rapport = $event->report;

            \Illuminate\Support\Facades\Log::warning('Envoi push refusé.', [
                'titre' => $event->message->toArray()['title'] ?? null,
                'hote' => parse_url($rapport->getEndpoint(), PHP_URL_HOST),
                'expire' => $rapport->isSubscriptionExpired(),
                'statut' => $rapport->getResponse()?->getStatusCode(),
                'raison' => preg_replace_callback(
                    '~https?://\S+~i',
                    static function (array $trouve): string {
                        $debut = (int) strpos($trouve[0], '://') + 3;
                        $autorite = (string) preg_replace('~[/?#].*$~s', '', substr($trouve[0], $debut));
                        $hote = parse_url($trouve[0], PHP_URL_HOST);
                        $vraisemblable = is_string($hote)
                            && preg_match('~^(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])$~', $hote) === 1
                            && ! str_contains($autorite, '\\')
                            && ! str_contains(substr($trouve[0], $debut + strlen($autorite)), '@');

                        return $vraisemblable ? substr($trouve[0], 0, $debut - 3).'://'.$hote : '[adresse masquée]';
                    },
                    $rapport->getReason(),
                ),
            ]);
        });
    }

    private function registerSetEvents(): void
    {
        Set::saved(function (Set $set): void {
            $user = $set->workoutLine->workout->user;

            /*
             * Le test disait « renseigne » et signifiait « ni nul ni zero ».
             * Les deux cas doivent bien etre ecartes — une serie a zero kilo ou
             * zero repetition ne produit que des records nuls — mais il faut
             * l'ecrire, d'autant que `PersonalRecordService::shouldSkipSync()`
             * refait le meme controle a l'arrivee : cette garde-ci n'evite que
             * la mise en file d'un travail sans objet.
             */
            if ($set->compteDansLesRecalculs() && $set->weight !== null && $set->weight > 0.0 && $set->reps !== null && $set->reps > 0) {
                if (config('app.env') === 'testing' || config('database.connections.mysql.database') === 'gym_tracker_testing') {
                    \App\Jobs\SyncPersonalRecord::dispatchSync($set, $user);
                } else {
                    \App\Jobs\SyncPersonalRecord::dispatch($set, $user)->afterCommit();
                }
            }

            /**
             * Un record ne faisait que monter. Corriger un poids mal saisi
             * laissait le chiffre gonflé sur le profil pour de bon, parce que
             * rien ne recalculait le record que la série corrigée détenait.
             */
            if ($set->wasChanged(['weight', 'reps', 'is_completed', 'is_warmup'])) {
                app(\App\Services\PersonalRecordService::class)->refreshRecordsHeldBy($set, $user);
            }

            app(\App\Services\RecommendedValuesService::class)->invaliderPour((int) $user->id);

            /*
             * Une série cochée ou décochée, ou qui devient échauffement ou
             * série de travail, dans une séance terminée la fait devenir
             * faite ou cesser de l'être (#2333) : la série de jours se
             * reconstruit (#2171). Dans une séance en cours, où se cochent les
             * séries, rien ne change pour elle et rien n'est lu. La fin se relit en
             * base : la séance en mémoire date d'avant l'écriture, et une fin
             * arrivée entre-temps a déjà recalculé sans cette série.
             */
            if (($set->wasChanged(['is_completed', 'is_warmup']) || ($set->wasRecentlyCreated && $set->is_completed)) && Workout::query()->whereKey($set->workoutLine->workout->getKey())->whereNotNull('ended_at')->exists()) {
                app(StreakService::class)->recalculerPourLaSeance($set->workoutLine->workout);
                self::oublierLesStatsDeSeancesApresLaTransaction((int) $user->id);
            }

            /*
             * Les recalculs des succès et des objectifs partent de l'écouteur
             * de `Set::booted()`, qui tourne après celui-ci, une fois écrit le
             * volume de la séance que lit le succès du volume cumulé (#2105).
             */
        });

        Set::deleted(function (Set $set): void {
            $idUtilisateur = $set->workoutLine?->workout?->user_id;

            if ($idUtilisateur !== null) {
                app(\App\Services\RecommendedValuesService::class)->invaliderPour((int) $idUtilisateur);
            }
        });

        // `personal_records.set_id` est ON DELETE SET NULL : apres coup, plus rien
        // ne dit ce que la serie detenait.
        Set::deleting(function (Set $set): void {
            app(\App\Services\PersonalRecordService::class)->retenirTypesDetenus($set);
        });

        /*
         * Sans garde sur une liste vide : `refreshFor()` regarde aussi, sous le
         * verrou de l'exercice, les records qu'une synchronisation a ecrits
         * pour la serie apres la lecture de `deleting` (#1984).
         */
        Set::deleted(function (Set $set): void {
            $records = app(\App\Services\PersonalRecordService::class);

            $records->refreshFor($set, null, $records->typesRetenus($set));
        });

        /*
         * Après la reconstruction des records ci-dessus, que lit l'objectif de
         * charge : les écouteurs d'un même événement tournent dans l'ordre où
         * ils sont posés. Sans ce recalcul, supprimer la série qui avait
         * atteint un objectif le laissait atteint (#1953).
         */
        Set::deleted(function (Set $set): void {
            $seance = $set->workoutLine?->workout;
            $user = $seance?->user;

            if ($user instanceof User) {
                // La série cochée d'une séance terminée qui disparaît peut lui
                // retirer sa place dans la série de jours (#2171).
                if ($set->is_completed && $seance?->ended_at !== null) {
                    app(StreakService::class)->recalculerPourLaSeance($seance);
                    self::oublierLesStatsDeSeancesApresLaTransaction((int) $user->id);
                }

                \App\Jobs\SyncUserGoals::dispatch($user);
            }
        });

        \App\Models\WorkoutLine::deleted(function (\App\Models\WorkoutLine $line): void {
            /**
             * Retirer un exercice emporte ses séries par un ON DELETE CASCADE,
             * qui ne déclenche aucun événement de modèle — sans ceci, un record
             * établi pendant une séance ensuite supprimée tenait indéfiniment,
             * en pointant vers une ligne qui n'existe plus.
             */
            $user = $line->workout?->user;

            /*
             * Le `?->` ci-dessus n'est pas decoratif : pendant la suppression en
             * cascade d'une seance, la ligne parente peut avoir disparu — c'est
             * le defaut corrige en #1476. Le docblock du modele declare pourtant
             * `workout` non nul, ce qui faisait de ce test une entree de
             * baseline : c'est le docblock qui est optimiste, pas la garde.
             */
            if ($user instanceof User) {
                app(\App\Services\PersonalRecordService::class)->recompute($user, $line->exercise_id);

                // Les séries cochées qu'emporte la ligne peuvent retirer à une
                // séance terminée sa place dans la série de jours (#2171).
                if ($line->workout?->ended_at !== null) {
                    app(StreakService::class)->recalculerPourLaSeance($line->workout);
                    self::oublierLesStatsDeSeancesApresLaTransaction((int) $user->id);
                }

                // Après les records, que lit l'objectif de charge (#1953).
                \App\Jobs\SyncUserGoals::dispatch($user);
            }
        });
    }

    /**
     * Une séance qui devient faite ou cesse de l'être (série cochée, série ou
     * ligne supprimée dans une séance terminée) change ce que comptent les
     * statistiques de séances (#2333) : leur version se renouvelle après la
     * validation de la transaction de l'écrivain, ou son annulation.
     */
    private static function oublierLesStatsDeSeancesApresLaTransaction(int $idUtilisateur): void
    {
        $renouveler = static fn () => \App\Services\Stats\ClesDeStats::invaliderSeancesDuCompte($idUtilisateur);

        \Illuminate\Support\Facades\DB::afterCommit($renouveler);
        \Illuminate\Support\Facades\DB::afterRollBack($renouveler);
    }

    private function registerWorkoutEvents(): void
    {
        Workout::saved(function (Workout $workout): void {
            /*
             * La série de jours ne compte que les séances faites, terminées
             * avec une série cochée (#2171). Une séance ne compte donc pas à
             * sa création, encore vide : elle compte quand elle se termine,
             * et cesse de compter quand le panneau la rouvre. Le début d'une
             * séance terminée qui change, par le panneau, déplace son jour,
             * qu'il quitte autant qu'il en gagne un (#1983). Dans ces cas, et
             * dans eux seuls, la série se reconstruit depuis les séances
             * faites ; renommer une séance n'y change rien.
             *
             * Le début d'une séance en cours, que ses réglages déplacent, ne
             * change rien non plus : elle n'est faite ni avant ni après, et
             * la lecture des séances faites ne servait à rien. Une
             * réouverture qui déplace aussi le début passe par la fin qui
             * change.
             *
             * L'avance d'un cran à la création comptait chaque séance dès
             * « Démarrer » : trois séances vides, trois jours de suite,
             * faisaient une série de trois jours.
             */
            if ($workout->wasChanged('ended_at') || ($workout->wasChanged('started_at') && $workout->ended_at !== null)) {
                app(StreakService::class)->recalculerPourLaSeance($workout);

                \App\Jobs\SyncUserAchievements::dispatch($workout->user);
                \App\Jobs\SyncUserGoals::dispatch($workout->user);
            }
        });

        /**
         * Supprimer une seance recalcule la serie depuis ce qui reste.
         *
         * Rien ne le faisait : `Workout::deleting` relachait le volume,
         * `Workout::deleted` reconstruisait les records, et la serie restait
         * telle quelle. `last_workout_at` continuait de pointer une seance
         * disparue — or c'est la seule memoire du service, donc l'ecart
         * calcule a la seance SUIVANTE partait d'une date fantome et cassait
         * une serie pourtant continue. `longest_streak` n'etait jamais revu a
         * la baisse non plus. C'est #1460.
         *
         * Reconstruction complete et non ajustement : c'est la seule facon
         * d'etre juste apres une suppression, qui peut retirer un jour au
         * milieu d'une suite aussi bien qu'a son extremite.
         */
        Workout::deleted(function (Workout $workout): void {
            app(StreakService::class)->recalculerPourLaSeance($workout);

            // Les objectifs se recalculent dans `Workout::booted()`, après les
            // records qu'ils lisent : cet écouteur-ci tourne avant (#1953).
        });
    }

    /**
     * Une pesée ou une mensuration de partie du corps relance le recalcul des
     * objectifs qui les suivent.
     *
     * Les parties du corps (tour de taille, poitrine…) se lisent dans
     * `body_part_measurements` depuis #1454 ; sans leurs écouteurs, saisir ou
     * supprimer une mesure ne faisait bouger l'objectif qu'à la pesée ou à la
     * série suivante (#1954).
     */
    private function registerMeasurementEvents(): void
    {
        BodyMeasurement::saved(fn (BodyMeasurement $bm) => \App\Jobs\SyncUserGoals::dispatch($bm->user));
        BodyMeasurement::deleted(fn (BodyMeasurement $bm) => \App\Jobs\SyncUserGoals::dispatch($bm->user));
        BodyPartMeasurement::saved(fn (BodyPartMeasurement $mesure) => \App\Jobs\SyncUserGoals::dispatch($mesure->user));
        BodyPartMeasurement::deleted(fn (BodyPartMeasurement $mesure) => \App\Jobs\SyncUserGoals::dispatch($mesure->user));
    }

    /**
     * Apprend Apple à Socialite, qui ne le fournit pas.
     *
     * `socialiteproviders/apple` était dans composer.json et rien n'avait jamais
     * dit à Socialite qu'il était là : `Socialite::driver('apple')` levait
     * « Driver [apple] not supported » — une erreur 500 sur le troisième bouton
     * de la page de connexion, avec ou sans identifiants configurés. Les
     * fournisseurs communautaires s'annoncent par cet événement ; sans écouteur,
     * le paquet est inerte.
     *
     * Le pilote annoncé est `FournisseurApple`, celui du paquet réglé sans
     * session et avec le nonce par cookie : le rappel d'Apple arrive en POST
     * inter-sites, sans cookie de session (#1911).
     *
     * Ce cookie arrive déjà chiffré par le paquet, avec `APP_KEY` : chiffré une
     * seconde fois par `EncryptCookies`, il pesait 827 octets, et la
     * redirection vers Apple passait le budget d'en-têtes du proxy inverse
     * (EnTetesDeReponseTest). Un cookie forgé ou modifié ne se déchiffre pas,
     * et le retour est refusé. L'exclusion est posée ici, à côté du pilote
     * qu'elle sert, et non dans bootstrap/app.php ; `except()` est statique et
     * survit d'une requête à l'autre sous Octane.
     */
    private function registerAppleSocialiteDriver(): void
    {
        Event::listen(function (SocialiteWasCalled $event): void {
            $event->extendSocialite('apple', FournisseurApple::class);
        });

        EncryptCookies::except(FournisseurApple::COOKIE_DU_NONCE);
    }

    /**
     * Sans mot de passe d'archive, aucune sauvegarde n'est écrite, qu'elle vienne
     * du planificateur, de Filament ou d'un `backup:run` lancé à la main.
     */
    private function refuserLesArchivesEnClair(): void
    {
        Event::listen(BackupManifestWasCreated::class, function (): void {
            if (blank(config('backup.backup.password'))) {
                throw new RuntimeException('BACKUP_ARCHIVE_PASSWORD est vide : aucune archive en clair ne sera écrite.');
            }
        });
    }

    /**
     * Le dump des sauvegardes garde les tables de Pulse, mais pas leurs lignes.
     *
     * Le `mysqldump` de l'image, celui de MariaDB, ne reconnaît pas les colonnes
     * générées d'un serveur MySQL : il écrit la valeur de `key_hash` dans ses
     * INSERT, que MySQL refuse en restaurant (erreur 3105), et la restauration
     * s'arrêtait à `pulse_aggregates`, sans les tables qui suivent. Ces lignes
     * ne sont que des métriques, et Pulse coupé ne les purge plus.
     *
     * L'option nomme la base dumpée, connue au moment du dump seulement : une
     * suite parallèle en change le nom après la lecture de la configuration.
     * `loose-` la fait ignorer, avec un avertissement, au client MySQL, qui ne
     * la connaît pas et nomme les colonnes de ses INSERT, sans `key_hash` ; la
     * clé `excludeTablesData` du paquet l'écrirait nue, et il refuserait le dump.
     */
    private function sauvegarderSansLesLignesDePulse(): void
    {
        Event::listen(DumpingDatabase::class, static function (DumpingDatabase $evenement): void {
            $dumper = $evenement->dbDumper;

            if (! $dumper instanceof MySql) {
                return;
            }

            foreach (self::TABLES_DE_PULSE as $table) {
                $dumper->addExtraOption("--loose-ignore-table-data={$dumper->getDbName()}.{$table}");
            }
        });
    }

    /**
     * Pulse, le lecteur de journaux et Horizon vivent hors du panneau, que sa
     * double authentification obligatoire (#2353) ne couvre donc pas : un
     * compte connecté par son seul mot de passe, avant son enrôlement, les
     * ouvrirait. Leurs capacités se refusent à un administrateur qui n'a pas
     * enrôlé son application, ou dont la session ne porte pas la preuve du
     * second facteur (`AssuranceDuSecondFacteur`, audit 5.2).
     *
     * Posée à l'enregistrement, avant `Gate::before` de Spatie (posé au
     * démarrage du paquet, qui répond vrai à qui tient la permission du même
     * nom : une permission Shield `viewPulse` accordée à un autre rôle ouvrirait
     * encore Pulse, la porte `Gate::define` d'en dessous n'étant jamais lue).
     */
    private function fermerLesOutilsAUnAdministrateurSansDoubleAuthentification(): void
    {
        Gate::before(static fn (?Authenticatable $utilisateur, string $capacite): ?bool => $utilisateur instanceof Admin
            && in_array($capacite, ['viewPulse', 'view-outils', 'view-logs'], true)
            && (! $utilisateur->aLaDoubleAuthentification() || ! AssuranceDuSecondFacteur::estPorteeSiSession($utilisateur)) ? false : null);
    }

    /**
     * Le lecteur de journaux vit sous /backoffice mais hors du panneau : sa porte
     * est `view-logs`, celle qui montre son lien dans le menu.
     *
     * Une porte du Gate, et non le rappel de `LogViewer::auth()` : le paquet lie
     * son service en `scoped`, qu'Octane oublie après chaque requête. Le rappel
     * posé au démarrage ne servait que la première requête d'un worker ; ensuite
     * `AuthorizeLogViewer` ne trouvait ni rappel ni porte, refusait tout le monde
     * en production (403, page et API), et laissait passer tout administrateur
     * du panneau ailleurs. Les définitions du Gate vivent dans l'application de
     * base, d'où chaque requête est clonée.
     *
     * Le paquet l'évalue par `Gate::authorize()`, donc pour l'utilisateur de la
     * garde par défaut, que `Filament\Http\Middleware\Authenticate` vient de
     * régler sur celle du panneau (`config/log-viewer.php`) : seul un
     * administrateur passe, même si un compte de l'application est connecté à
     * côté.
     */
    private function ouvrirLeLecteurDeJournaux(): void
    {
        Gate::define('viewLogViewer', fn (?Authenticatable $utilisateur = null): bool => $utilisateur instanceof Admin
            && $utilisateur->can('view-logs'));
    }

    /**
     * La collecte des erreurs du navigateur a son limiteur, par compte, par
     * adresse et pour toute l'application :
     * `ErreurNavigateur::RAPPORTS_PAR_MINUTE` par minute et
     * `RAPPORTS_PAR_JOUR` par jour, chacun sous sa clé (deux limites sous une
     * même clé compteraient chaque envoi deux fois). Au-delà, la route répond
     * 204 sans rien écrire : le rapporteur de la page ne réessaie pas, et un
     * rapport refusé ne se distingue pas d'un rapport gardé. Le limiteur vit
     * dans le singleton de l'application de base, que les requêtes d'Octane
     * partagent.
     */
    private function plafonnerLaCollecteDesErreursDuNavigateur(): void
    {
        RateLimiter::for(ErreurNavigateur::LIMITEUR, static function (Request $requete): array {
            $compte = $requete->user();
            $cle = $compte instanceof User ? 'compte:'.$compte->id : 'adresse:'.$requete->ip();
            $sansRienEcrire = static fn (): HttpResponse => response()->noContent();

            return [
                Limit::perMinute(ErreurNavigateur::RAPPORTS_PAR_MINUTE)->by('minute|'.$cle)->response($sansRienEcrire),
                Limit::perDay(ErreurNavigateur::RAPPORTS_PAR_JOUR)->by('jour|'.$cle)->response($sansRienEcrire),
                Limit::perMinute(ErreurNavigateur::RAPPORTS_PAR_ADRESSE_PAR_MINUTE)->by('minute|adresse:'.$requete->ip())->response($sansRienEcrire),
                Limit::perDay(ErreurNavigateur::RAPPORTS_PAR_ADRESSE_PAR_JOUR)->by('jour|adresse:'.$requete->ip())->response($sansRienEcrire),
                Limit::perDay(ErreurNavigateur::RAPPORTS_GLOBAUX_PAR_JOUR)->by('global|jour')->response($sansRienEcrire),
            ];
        });
    }

    /**
     * La collecte des navigations lentes a son limiteur, sur le modèle de
     * celui des erreurs du navigateur : par compte, par adresse et pour toute
     * l'application, chacun sous sa clé, et au-delà la route répond 204 sans
     * rien écrire (`NavigationLente::RAPPORTS_PAR_MINUTE` et suivants).
     */
    private function plafonnerLaCollecteDesNavigationsLentes(): void
    {
        RateLimiter::for(NavigationLente::LIMITEUR, static function (Request $requete): array {
            $compte = $requete->user();
            $cle = $compte instanceof User ? 'compte:'.$compte->id : 'adresse:'.$requete->ip();
            $sansRienEcrire = static fn (): HttpResponse => response()->noContent();

            return [
                Limit::perMinute(NavigationLente::RAPPORTS_PAR_MINUTE)->by('minute|'.$cle)->response($sansRienEcrire),
                Limit::perDay(NavigationLente::RAPPORTS_PAR_JOUR)->by('jour|'.$cle)->response($sansRienEcrire),
                Limit::perMinute(NavigationLente::RAPPORTS_PAR_ADRESSE_PAR_MINUTE)->by('minute|adresse:'.$requete->ip())->response($sansRienEcrire),
                Limit::perDay(NavigationLente::RAPPORTS_PAR_ADRESSE_PAR_JOUR)->by('jour|adresse:'.$requete->ip())->response($sansRienEcrire),
                Limit::perDay(NavigationLente::RAPPORTS_GLOBAUX_PAR_JOUR)->by('global|jour')->response($sansRienEcrire),
            ];
        });
    }

    /**
     * Livewire n'envoie de fichier qu'à un composant qui en a déclaré un : le
     * panneau n'en déclare aucun, et un appel `_startUpload`, `_finishUpload`,
     * `_removeUpload` ou `_uploadErrored` sur un autre composant, celui des
     * notifications de la page de connexion compris, répondait 500 ou, sur
     * une page du panneau, signait une adresse d'envoi (audit 6.3, 6.7). Il se
     * refuse en 403 avant tout traitement de Livewire, et la route d'envoi
     * elle-même, comme celle de l'aperçu, ne sert qu'un administrateur connecté,
     * depuis une adresse admise.
     */
    private function refuserLesEnvoisDeFichiersDeLivewire(): void
    {
        config(['livewire.temporary_file_upload.middleware' => [IpWhitelist::class, 'auth:admin', ExigeLaDoubleAuthentificationDuPanneau::class, 'throttle:60,1']]);
        FilePreviewController::$middleware = ['web', IpWhitelist::class, 'auth:admin', ExigeLaDoubleAuthentificationDuPanneau::class];

        \Livewire\on('call', static function (object $composant, string $methode, array $parametres): void {
            if (! in_array($methode, ['_startUpload', '_finishUpload', '_removeUpload', '_uploadErrored'], true)) {
                return;
            }

            abort_unless(
                is_string($parametres[0] ?? null)
                    && method_exists($composant, 'isFileUploadForSchemaComponent')
                    && $composant->isFileUploadForSchemaComponent($parametres[0]) === true,
                403,
            );
        });
    }

    /**
     * Les greffons demandent `create-backup`, `download-backup`, `delete-backup`
     * et `view-health` ; Shield ne les connaît pas et ne pose aucune porte pour
     * le super administrateur, si bien que personne ne voyait le bouton. Les
     * quatre capacités des exceptions suivent le même chemin : la ressource
     * s'ouvre au super administrateur sans passer par `shield:generate` en
     * production, et une permission Shield accordée à un autre rôle marche aussi.
     *
     * `view-diagnostic` ouvre la page « Aperçu du diagnostic » (#2032), qui
     * montre ce que l'agent de maintenance lirait des exceptions, de la
     * santé, des files et des erreurs navigateur.
     *
     * `viewPulse` aussi : Pulse pose sa propre porte, ouverte au seul
     * environnement `local`, si bien que `/backoffice/pulse` répondait 403 en
     * production et que son lien restait caché. La nôtre est définie après la
     * sienne (Pulse la pose dès que le Gate est résolu, donc avant notre premier
     * `Gate::define`) et la remplace, en local compris.
     *
     * Les capacités `DeleteAny:…` ouvrent la suppression groupée de chaque
     * table du panneau qui en porte une (méthode `deleteAny()` des policies) :
     * Shield ne les crée qu'à `shield:generate`, que rien ne lance au
     * déploiement, et le super administrateur les tient d'ici. Chaque ligne
     * choisie passe encore par `delete()`, donc par sa permission `Delete:…`.
     * `sync-planning` ouvre « Relire le planning » des tâches planifiées.
     */
    private function ouvrirLesOutilsAuSuperAdministrateur(): void
    {
        $capacites = [
            'create-backup',
            'download-backup',
            'delete-backup',
            'view-health',
            'ViewAny:ExceptionEnregistree',
            'View:ExceptionEnregistree',
            'Delete:ExceptionEnregistree',
            'ViewAny:ErreurNavigateur',
            'View:ErreurNavigateur',
            'Delete:ErreurNavigateur',
            'ViewAny:TachePlanifiee',
            'View:TachePlanifiee',
            'sync-planning',
            'DeleteAny:User',
            'DeleteAny:Workout',
            'DeleteAny:Goal',
            'DeleteAny:Exercise',
            'DeleteAny:Supplement',
            'DeleteAny:Achievement',
            'DeleteAny:Role',
            'DeleteAny:ExceptionEnregistree',
            'DeleteAny:ErreurNavigateur',
            'ViewAny:NavigationLente',
            'View:NavigationLente',
            'view-logs',
            'view-outils',
            'view-diagnostic',
            'viewPulse',
        ];

        foreach ($capacites as $capacite) {
            Gate::define($capacite, fn (?Authenticatable $utilisateur = null): bool => $utilisateur instanceof Admin
                && $utilisateur->estSuperAdministrateur());
        }
    }

    /**
     * Les capacités de la liste suivent le nom du rôle : le rôle du super
     * administrateur ne se renomme pas, et aucun autre rôle ne prend son nom.
     * `RolePolicy` ne laisse modifier ce rôle qu'à qui le porte ; ce qu'un
     * client écrit dans le formulaire des rôles de Shield (`data.name`, le
     * chemin de son champ, où le refus s'affiche) n'est vérifié qu'ici, par
     * le modèle. Un rôle créé sous ce nom, quand il n'existe pas encore, ne
     * s'accorde à personne depuis le panneau.
     */
    private function garderLeNomDuRoleDuSuperAdministrateur(): void
    {
        Role::updating(static function (Role $role): void {
            $nom = Admin::roleDuSuperAdministrateur();

            if ($role->isDirty('name') && in_array($nom, [$role->getOriginal('name'), $role->getAttribute('name')], true)) {
                throw ValidationException::withMessages([
                    'data.name' => "Le rôle « {$nom} » garde son nom, et aucun autre rôle ne le prend : les capacités du super administrateur suivent ce nom.",
                ]);
            }
        });
    }
}
