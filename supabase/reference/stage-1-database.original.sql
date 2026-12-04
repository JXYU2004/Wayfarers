CREATE TABLE Form (
	form_id BIGINT PRIMARY KEY,
	json JSONB NOT NULL
);

CREATE TABLE Session (
	session_hash BYTEA PRIMARY KEY,
	created_at TIMESTAMPTZ NOT NULL,
	last_seen_on TIMESTAMPTZ NOT NULL,
	-- form_id should be set to null if form is deleted
	form_id BIGINT REFERENCES Form(form_id) 
ON DELETE SET NULL ON UPDATE CASCADE,
CHECK(created_at <= last_seen_on)
);

CREATE TYPE TRAVEL_INTERESTS AS ENUM (
'Nature & scenery',
'Adventure & outdoor activities',
'Cities & culture',
'Food & local experiences',
'Shopping & entertainment',
'Photography & sightseeing',
'Relaxation & leisure',
'Hidden gems & local discoveries'
);

CREATE TABLE Interest (
	type TRAVEL_INTERESTS,
	score INT NOT NULL CHECK(score BETWEEN 0 AND 10),
	top_3 BOOLEAN NOT NULL,
	form_id BIGINT REFERENCES Form(form_id) 
ON DELETE CASCADE ON UPDATE CASCADE,
PRIMARY KEY(type, form_id)
);

CREATE TYPE TRAVEL_COMPANIONS AS ENUM (
'Solo',
'Friends',
'Family',
'Partner',
'Other'
);

CREATE TYPE TRANSPORT_PREFERENCE AS ENUM (
	'Public transport',
	'Rental car',
	'Combination',
	'Not decided yet'
);

CREATE TABLE Trip (
	form_id BIGINT PRIMARY KEY REFERENCES Form(form_id)
		ON DELETE CASCADE ON UPDATE CASCADE,
	departure_date DATE NOT NULL,
	return_date DATE NOT NULL,
	number_of_travellers INT NOT NULL 
CHECK(number_of_travellers BETWEEN 1 AND 50),
	travel_companions TRAVEL_COMPANIONS NOT NULL,
	starting_location TEXT NOT NULL,
	ending_location TEXT NOT NULL,
	transport_preference TRANSPORT_PREFERENCE NOT NULL,
	CHECK(departure_date <= return_date),
	CHECK(travel_companions IS NULL OR travel_companions <> 'Solo' 
		OR number_of_travellers = 1)
);

CREATE TABLE Country (
	country VARCHAR(64) PRIMARY KEY
);

CREATE TABLE Destination (
	country VARCHAR(64) REFERENCES Country(country),
	form_id BIGINT REFERENCES Trip(form_id)
ON UPDATE CASCADE ON DELETE CASCADE,
	PRIMARY KEY(country, form_id)
);

CREATE TYPE TRAVEL_PACE AS ENUM (
	'Relaxed',
	'Balanced',
	'Packed'
);

CREATE TYPE ADVENTURE_LEVEL AS ENUM (
	'Easy-going',
	'Moderate',
	'Adventurous'
);

CREATE TYPE TOURIST_PREFERENCE AS ENUM (
	'Iconic attractions',
	'Local life & hidden gems',
	'A mixture of both'
);

CREATE TYPE DAILY_SCHEDULE AS ENUM (
	'Early starts',
	'Flexible schedule',
	'Late mornings'
);

CREATE TYPE FREE_TIME_PREFERENCE AS ENUM (
	'A structured schedule',
	'Some free time',
	'Spontaneous exploring'
);

CREATE TABLE Travel_Style (
	form_id BIGINT PRIMARY KEY REFERENCES Form(form_id)
		ON DELETE CASCADE ON UPDATE CASCADE,
	travel_pace TRAVEL_PACE NOT NULL,
	adventure_level ADVENTURE_LEVEL NOT NULL,
	tourist_preference TOURIST_PREFERENCE NOT NULL,
	daily_schedule DAILY_SCHEDULE NOT NULL,
	free_time_preference FREE_TIME_PREFERENCE NOT NULL,
	additional_travel_instructions TEXT
);


CREATE TYPE BUDGET_PREFERENCE AS ENUM (
	'Budget',
	'Mid-range',
	'Premium',
	'Luxury',
	'Undecided'
);

CREATE TYPE ACCOMMODATION_PREFERENCE AS ENUM (
	'Hostels',
	'Hotels',
	'Resorts',
	'Flexible'
);

CREATE TYPE MAX_DAILY_TRAVEL_TIME AS ENUM (
	'Less than 1 hour',
	'1–2 hours',
	'2–3 hours',
	'3–5 hours',
	'Flexible'
);

CREATE TYPE WALKING_PREFERENCE AS ENUM (
	'Minimal walking',
	'Moderate walking',
	'Extensive walking is fine'
);

CREATE TABLE Practical_Preference (
	form_id BIGINT PRIMARY KEY REFERENCES Form(form_id)
		ON DELETE CASCADE ON UPDATE CASCADE,
	budget_preference BUDGET_PREFERENCE NOT NULL,
	accommodation_preference ACCOMMODATION_PREFERENCE NOT NULL,
	max_daily_travel_time MAX_DAILY_TRAVEL_TIME NOT NULL,
	walking_preference WALKING_PREFERENCE NOT NULL,
	previously_visited_places TEXT,
	activities_to_avoid TEXT,
	additional_travel_instructions TEXT
);

-- Delete orphaned forms without sessions
-- If forms are inserted without being referenced by a session,
-- ANY session deletion or form_id update will result in their deletion
CREATE OR REPLACE FUNCTION delete_sessionless_forms()
RETURNS TRIGGER AS $$
BEGIN
	DELETE FROM Form f
	WHERE NOT EXISTS (
SELECT 1 FROM Session s
WHERE s.form_id = f.form_id);
	RETURN NULL;
END; $$ LANGUAGE plpgsql;

CREATE TRIGGER on_session_modified
AFTER DELETE OR UPDATE OF form_id ON Session
FOR EACH STATEMENT
EXECUTE FUNCTION delete_sessionless_forms();