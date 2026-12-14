from locust import HttpUser, task, between


class SolarPlexUser(HttpUser):
    wait_time = between(0.5, 1.5)

    @task(3)
    def home(self):
        self.client.get("/")

    @task(2)
    def catalog_sort(self):
        self.client.get("/catalog?cat=1&sort=pret_asc")

    @task(2)
    def catalog_search(self):
        self.client.get("/catalog?q=panou")

    @task(2)
    def product_detail(self):
        self.client.get("/produs/1")

    @task(1)
    def db_health(self):
        self.client.get("/test")

    @task(1)
    def admin_unauthenticated(self):
        with self.client.get("/admin", allow_redirects=False, catch_response=True) as res:
            if res.status_code == 302 and res.headers.get("Location") == "/login":
                res.success()
            else:
                res.failure(f"Expected 302 -> /login, got {res.status_code}")
