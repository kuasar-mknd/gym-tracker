<?php

declare(strict_types=1);

namespace Tests\Feature\Security;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ViewErrorBag;
use Tests\TestCase;

class PasswordUpdateRateLimitTest extends TestCase
{
    // tests/Pest.php applies RefreshDatabase through pest()->use(...)->in('Feature'),
    // which only covers Pest files — not classic PHPUnit classes like this one. The
    // class ran green anyway because sequential runs left a migrated database behind;
    // under `test -p` each process gets its own database and the schema was missing.
    use RefreshDatabase;

    private function messageDuRefus(): string
    {
        $erreurs = session('errors');
        $this->assertInstanceOf(ViewErrorBag::class, $erreurs);
        $message = $erreurs->get('current_password')[0];
        $this->assertIsString($message);

        return $message;
    }

    public function test_password_update_is_rate_limited(): void
    {
        $user = User::factory()->create([
            'password' => Hash::make('password'),
        ]);

        $this->actingAs($user);

        // Fail 5 times
        for ($i = 0; $i < 5; $i++) {
            $response = $this->put(route('password.update'), [
                'current_password' => 'wrong-password',
                'password' => 'new-password123',
                'password_confirmation' => 'new-password123',
            ]);

            $response->assertSessionHasErrors('current_password');
            $this->assertNotEquals(trans('auth.throttle', ['seconds' => 60, 'minutes' => 1]), $this->messageDuRefus());
        }

        // 6th attempt should be rate limited
        $response = $this->put(route('password.update'), [
            'current_password' => 'wrong-password',
            'password' => 'new-password123',
            'password_confirmation' => 'new-password123',
        ]);

        $response->assertSessionHasErrors('current_password');

        // The expected message might be slightly off in time compared to when the rate limiter sets it
        // and when RateLimiter::availableIn() is called in the test.
        // It's safer to just check if it contains the rate limit message structure.

        $this->assertStringContainsString('Réessaie dans', $this->messageDuRefus());
        $this->assertStringContainsString('secondes.', $this->messageDuRefus());
    }

    public function test_successful_password_update_clears_rate_limiter(): void
    {
        $user = User::factory()->create([
            'password' => Hash::make('password'),
        ]);

        $this->actingAs($user);

        // Fail 3 times
        for ($i = 0; $i < 3; $i++) {
            $this->put(route('password.update'), [
                'current_password' => 'wrong-password',
                'password' => 'new-password123',
                'password_confirmation' => 'new-password123',
            ]);
        }

        $this->assertEquals(3, RateLimiter::attempts('update-password-'.$user->id));

        // Succeed
        $this->put(route('password.update'), [
            'current_password' => 'password',
            'password' => 'new-password123',
            'password_confirmation' => 'new-password123',
        ]);

        $this->assertEquals(0, RateLimiter::attempts('update-password-'.$user->id));
    }
}
