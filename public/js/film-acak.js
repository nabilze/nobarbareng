// Komponen React pertama: rekomendasi film acak (tanpa build step / JSX)
(function () {
    const h = React.createElement;

    function FilmAcak() {
        const [film, setFilm] = React.useState(null);
        const [pesan, setPesan] = React.useState("");

        async function acak() {
            setPesan("");
            try {
                const res = await fetch("/api/films");
                if (!res.ok) throw new Error();
                const films = await res.json();
                if (!films.length) return setPesan("Belum ada film.");
                const lain = films.filter(f => !film || f.id !== film.id);
                const daftar = lain.length ? lain : films;
                setFilm(daftar[Math.floor(Math.random() * daftar.length)]);
            } catch {
                setPesan("Gagal mengambil daftar film.");
            }
        }

        return h("section", { style: { maxWidth: 1240, margin: "24px auto 0", padding: "0 20px", display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" } },
            h("button", { type: "button", className: "btn-primary", onClick: acak }, "Bingung? Acak Film"),
            film && h("strong", null, film.title + " (" + film.genre + ")"),
            film && h("button", { type: "button", className: "btn-secondary", onClick: () => window.openFilm(film.id) }, "Putar"),
            pesan && h("span", { role: "status" }, pesan)
        );
    }

    ReactDOM.createRoot(document.getElementById("react-acak")).render(h(FilmAcak));
})();
