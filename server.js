const express = require("express");
const session = require("express-session");
const path = require("path");
const pool = require("./config/db");
const bcrypt = require("bcrypt");
const app = express();

app.set("view engine", "ejs");
app.use(express.urlencoded({ extended: true }));
app.use(express.static("public"));


app.use(session({
    secret: "college-secret-key",
    resave: false,
    saveUninitialized: false
}));

app.use(session({
    secret: "secret-key",
    resave: false,
    saveUninitialized: false
}));

function isLoggedIn(req, res, next) {
    if (req.session.user) {
        next();
    } else {
        res.redirect("/login");
    }
}

function isStaff(req, res, next) {
    if (req.session.user && req.session.user.role === "staff") {
        next();
    } else {
        res.send("Access Denied");
    }
}

function isStudent(req, res, next) {
    if (req.session.user && req.session.user.role === "student") {
        next();
    } else {
        res.send("Access Denied");
    }
}


pool.query("SELECT NOW()", (err, result) => {
    if (err) {
        console.log("DB Connection Error", err);
    } else {
        console.log("Database Connected");
    }
});

app.get("/register",(req,res)=>{
    res.render("register");
})

app.get("/login", (req, res) => {
    res.render("login");
});

app.get("/logout", (req, res) => {
    req.session.destroy(() => {
        res.redirect("/login");
    });
});

app.get("/create-announcement", isLoggedIn, (req, res) => {
    res.render("create-announcement");
});

app.get("/staff/dashboard", isLoggedIn,isStaff,(req, res) => {
    res.send("Welcome Staff " + req.session.user.name);
});

app.get("/student/dashboard",isLoggedIn,isStudent, (req, res) => {
    res.send("Welcome Student " + req.session.user.name);
});
app.get("/",(req,res)=>{
    res.render("home");
})
app.post("/create-announcement", isLoggedIn, async (req, res) => {

    const { title, description, date, type, venue, participant_limit } = req.body;
    const createdBy = req.session.user.id;

    try {
        await pool.query(
            "INSERT INTO announcements (title, description, date, venue, type, created_by, participant_limit) VALUES ($1,$2,$3,$4,$5,$6,$7)",
            [title, description, date, venue, type, createdBy, participant_limit || 0]
        );

        res.send("Announcement Created Successfully");

    } catch (err) {
        console.log(err);
        res.send("Error creating announcement");
    }
});


app.post("/register", async (req, res) => {
    const { name, email, password } = req.body;

    try {
        const hashedPassword = await bcrypt.hash(password, 10);

        await pool.query(
            "INSERT INTO users (name, email, password, role) VALUES ($1,$2,$3,$4)",
            [name, email, hashedPassword, "student"]
        );

        res.send("Registration Successful");
    } catch (err) {
        console.log(err);
        res.send("Error registering user");
    }
});

app.get("/official-announcements", isLoggedIn, async (req, res) => {
    try {
        const result = await pool.query(`
    SELECT 
        announcements.*,
        users.name,
        announcements.participant_limit,
        COUNT(registration_participants.id) AS participant_count,
        BOOL_OR(registration_participants.user_id = $1) AS already_registered
    FROM announcements
    JOIN users ON announcements.created_by = users.id
    LEFT JOIN registration_participants 
        ON announcements.id = registration_participants.announcement_id
    WHERE users.role = 'staff'
    AND announcements.date >= CURRENT_DATE
    GROUP BY announcements.id, users.name
    ORDER BY announcements.date
`, [req.session.user.id]);



        res.render("official-announcements", { announcements: result.rows });

    } catch (err) {
        console.log(err);
        res.send("Error loading announcements");
    }
});

app.get("/student-announcements", isLoggedIn, async (req, res) => {
    try {
        const result = await pool.query(`
    SELECT 
        announcements.*,
        users.name,
        announcements.participant_limit,
        COUNT(registration_participants.id) AS participant_count,
        BOOL_OR(registration_participants.user_id = $1) AS already_registered
    FROM announcements
    JOIN users ON announcements.created_by = users.id
    LEFT JOIN registration_participants 
        ON announcements.id = registration_participants.announcement_id
    WHERE users.role = 'student'
    AND announcements.date >= CURRENT_DATE
    GROUP BY announcements.id, users.name
    ORDER BY announcements.date
`, [req.session.user.id]);



        res.render("student-announcements", { announcements: result.rows });

    } catch (err) {
        console.log(err);
        res.send("Error loading announcements");
    }
});

app.post("/login", async (req, res) => {
    const { email, password } = req.body;

    try {
        const result = await pool.query(
            "SELECT * FROM users WHERE email = $1",
            [email]
        );

        if (result.rows.length === 0) {
            return res.send("User not found");
        }

        const user = result.rows[0];

        const match = await bcrypt.compare(password, user.password);

        if (!match) {
            return res.send("Incorrect password");
        }

        // Store user in session
        req.session.user = {
            id: user.id,
            name: user.name,
            role: user.role
        };

        // Role-based redirect
        if (user.role === "staff") {
            res.redirect("/");
        } else {
            res.redirect("/");
        }

    } catch (err) {
        console.log(err);
        res.send("Login error");
    }
});

app.post("/participate/:id", isLoggedIn, isStudent, async (req, res) => {

    const announcementId = req.params.id;
    const studentId = req.session.user.id;

    try {

        // 🔹 1. Get current participant count
        const countResult = await pool.query(
            "SELECT COUNT(*) FROM registration_participants WHERE announcement_id = $1",
            [announcementId]
        );

        const currentCount = parseInt(countResult.rows[0].count);

        // 🔹 2. Get participant limit
        const limitResult = await pool.query(
            "SELECT participant_limit FROM announcements WHERE id = $1",
            [announcementId]
        );

        const limit = limitResult.rows[0].participant_limit;

        // 🔹 3. Check if full
        if (limit > 0 && currentCount >= limit) {
            return res.send("Registration Full");
        }

        // 🔹 4. Insert registration
        await pool.query(
            "INSERT INTO registration_participants (user_id, announcement_id) VALUES ($1,$2)",
            [studentId, announcementId]
        );

        

    } catch (err) {

        if (err.code === "23505") {
            res.send("You already registered.");
        } else {
            console.log(err);
            res.send("Registration error");
        }
    }
});

app.post("/participants/:id", isLoggedIn, async (req, res) => {

    const announcementId = req.params.id;

    try {

        const result = await pool.query(`
            SELECT users.name, users.email
            FROM registration_participants
            JOIN users ON registration_participants.user_id = users.id
            WHERE registration_participants.announcement_id = $1
            ORDER BY users.name
        `, [announcementId]);

        res.render("participants", { 
            participants: result.rows 
        });

    } catch (err) {
        console.log(err);
        res.send("Error loading participants");
    }
});



app.listen(3000, () => {
    console.log("Server running on http://localhost:3000");
});
